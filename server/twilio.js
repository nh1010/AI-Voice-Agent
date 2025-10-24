const express = require('express');
const { twiml: Twiml } = require('twilio');
const Twilio = require('twilio');
require('dotenv').config();

const leads = require('./leads');
const vanessa = require('./vanessa');

const router = express.Router();

const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const callerId = process.env.TWILIO_CALLER_ID; // Verified/Outbound Twilio number
const acquisitionsLead = process.env.ACQ_LEAD_PHONE; // Target warm handoff number

const twilioClient = accountSid && authToken ? Twilio(accountSid, authToken) : null;
const baseUrl = process.env.BASE_URL || '';
const VOICE = process.env.TWILIO_VOICE || 'Polly.Joanna';
const VOICE_RATE = process.env.TWILIO_VOICE_RATE || 'medium'; // 'x-slow'|'slow'|'medium'|'fast'|'x-fast' or percent
const VOICE_PITCH = process.env.TWILIO_VOICE_PITCH || '+2%';
const tts = require('./tts');

function escapeXml(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function toSSML(text) {
    const safe = escapeXml(text);
    const content = `${safe}<break time="150ms"/>`;
    const prosody = `<prosody rate="${VOICE_RATE}" pitch="${VOICE_PITCH}">${content}</prosody>`;
    return `<speak>${prosody}</speak>`;
}

function sayGather(response, message, actionPath) {
    const actionUrl = baseUrl ? `${baseUrl}${actionPath}` : actionPath;
    const gather = response.gather({
        input: 'speech',
        language: 'en-US',
        speechTimeout: 'auto',
        timeout: 6,
        hints: 'yes,no,maybe,later,not interested,call back,price,timing,sell,condition,owner',
        action: actionUrl,
        method: 'POST'
    });
    if (tts.ENABLED) {
        // Play pre-synthesized audio for more human voice
        // Note: TwiML Speak after Play as fallback
        // We cannot await here since TwiML is synchronous; synthesize ahead of time quickly
        // For simplicity in prototype, use a blocking sync-like flow via deasync-style promise wait is avoided.
        // So we provide both: Play (if cached) and Say fallback.
        // Best-effort: kick off synth in background (will be cached next time)
        tts.synthesize(message).then((publicPath) => void publicPath).catch(() => {});
        // Attempt to serve cached file immediately if exists
        const fs = require('fs');
        const path = require('path');
        const key = require('crypto').createHash('sha1').update(message).digest('hex').slice(0, 16);
        const filePath = path.join(__dirname, '..', 'public', 'tts', `${key}.mp3`);
        const publicPath = `/public/tts/${key}.mp3`;
        if (fs.existsSync(filePath)) {
            gather.play({}, publicPath);
        }
    }
    gather.say({ voice: VOICE }, toSSML(message));
	return response;
}

function endCall(response, message) {
    if (tts.ENABLED) {
        tts.synthesize(message).then((publicPath) => void publicPath).catch(() => {});
        const fs = require('fs');
        const path = require('path');
        const key = require('crypto').createHash('sha1').update(message).digest('hex').slice(0, 16);
        const filePath = path.join(__dirname, '..', 'public', 'tts', `${key}.mp3`);
        const publicPath = `/public/tts/${key}.mp3`;
        if (fs.existsSync(filePath)) {
            response.play({}, publicPath);
        }
    }
    response.say({ voice: VOICE }, toSSML(message));
	response.hangup();
	return response;
}

// Create an outbound call
router.post('/call', async (req, res) => {
	try {
		if (!twilioClient) {
			return res.status(400).json({ error: 'Twilio client not configured. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.' });
		}
		const to = (req.body && req.body.to) || req.query.to;
		if (!to) {
			return res.status(400).json({ error: 'Missing "to" phone number' });
		}
        const webhookBase = baseUrl || `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
        const url = `${webhookBase}/twilio/voice/intro`;
		const call = await twilioClient.calls.create({
			to,
			from: callerId,
			url
		});
		return res.json({ ok: true, sid: call.sid });
	} catch (err) {
		console.error('Error creating call', err);
		return res.status(500).json({ error: 'Failed to create call' });
	}
});

// Initial greeting and intent question
router.post('/voice/intro', (req, res) => {
	const response = new Twiml.VoiceResponse();
	const callSid = req.body && req.body.CallSid;
    console.log('[voice/intro]', { callSid, from: req.body.From, to: req.body.To });
	leads.getOrCreateCallState(callSid, {
		to: req.body.To || req.body.Called,
		from: req.body.From || req.body.Caller,
		stage: 'intro'
	});
    sayGather(
        response,
        "Hi, this is Vanessa with a local home-buying team. Are you the homeowner? And have you thought about selling anytime soon?",
        '/twilio/voice/process?step=intent'
    );
	res.type('text/xml');
	return res.send(response.toString());
});

// Process conversational steps
router.post('/voice/process', async (req, res) => {
	const response = new Twiml.VoiceResponse();
	const callSid = req.body && req.body.CallSid;
	const transcript = (req.body && (req.body.SpeechResult || req.body.TranscriptionText || '')) || '';
    const step = ((req.query && req.query.step) || 'intent').toString().toLowerCase().trim();
	const state = leads.getOrCreateCallState(callSid, {
		to: req.body.To || req.body.Called,
		from: req.body.From || req.body.Caller,
		stage: step
	});
    console.log('[voice/process] incoming', { callSid, step, transcript });

	if (!transcript) {
		sayGather(response, "Sorry, I didn't catch that. Are you considering selling your property?", '/twilio/voice/process?step=intent');
		res.type('text/xml');
		return res.send(response.toString());
	}

	try {
		const decision = await vanessa.decideNextAction({ step, transcript, state });
		// Update memory
		leads.updateCallState(callSid, decision.stateUpdate || {});
        console.log('[voice/process] decision', { callSid, type: decision.type, nextStep: decision.nextStep });

		if (decision.type === 'dnc') {
			leads.logCallOutcome(callSid, {
				status: 'do_not_call',
				reason: decision.reason || 'Requested removal',
				transcript
			});
			endCall(response, 'Understood. We will remove you from our list. Have a great day. Goodbye.');
		} else if (decision.type === 'not_interested') {
			leads.logCallOutcome(callSid, { status: 'not_interested', transcript });
			endCall(response, 'Thanks for letting me know. Have a great day. Goodbye.');
		} else if (decision.type === 'callback') {
			leads.logCallOutcome(callSid, { status: 'call_back', when: decision.when || 'unspecified', transcript });
			endCall(response, 'No problem, I will note to follow up later. Thanks for your time.');
		} else if (decision.type === 'end') {
			leads.logCallOutcome(callSid, { status: 'ended', reason: decision.reason || 'conversation_concluded', transcript });
			endCall(response, decision.prompt || 'Thank you for your time. Goodbye.');
		} else if (decision.type === 'ask') {
			let nextStep = (decision.nextStep || 'price').toString();
			// Ensure we move past condition quickly: if we already have a condition saved, skip to price
			if (nextStep === 'condition' && (state.condition || decision.stateUpdate?.condition)) {
				nextStep = 'price';
			}
			sayGather(response, decision.prompt, `/twilio/voice/process?step=${encodeURIComponent(nextStep)}`);
		} else if (decision.type === 'qualify_and_transfer') {
			// Log lead and warm transfer
			const lead = leads.addLead({
				callSid,
				to: state.to,
				from: state.from,
				price: state.price || null,
				timing: state.timing || null,
				condition: state.condition || null,
				intent: 'interested'
			});
			if (acquisitionsLead) {
				response.say({ voice: 'Polly.Joanna' }, 'Great, I will connect you with my colleague now. One moment.');
				const dial = response.dial({ callerId });
				dial.number({}, acquisitionsLead);
			} else {
				response.say({ voice: 'Polly.Joanna' }, 'Thanks! We will follow up with you shortly. Goodbye.');
				response.hangup();
			}
		} else {
			// Fallback: reprompt
			sayGather(response, "Thanks. Could you share your ballpark price and ideal timing to sell?", '/twilio/voice/process?step=timing');
		}
	} catch (err) {
		console.error('Process error', err);
		sayGather(response, "Sorry about that. Could you let me know if you're considering selling your property?", '/twilio/voice/process?step=intent');
	}

	res.type('text/xml');
	return res.send(response.toString());
});

module.exports = router;


