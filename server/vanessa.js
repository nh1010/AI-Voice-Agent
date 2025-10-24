const OpenAI = require('openai');
require('dotenv').config();

const client = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const DEBUG = /^1|true|yes$/i.test(process.env.DEBUG_VANESSA || '');

// Warm, varied prompts to avoid repetition/robotic feel
const PROMPTS = {
    intent: [
        "Hi, this is Vanessa—quick question: are you the homeowner, and would you consider selling if it made sense?",
        "Hey, it's Vanessa calling about your place. Are you the owner, and open to an offer if the numbers worked?"
    ],
    identity: [
        "Great question — I’m with a small local acquisitions team. We buy directly, often for cash, and can close on your timeline. Would you be open to selling if the price made sense?"
    ],
    condition: [
        "To see if we’re a fit, how would you describe the home’s condition — move‑in ready, needs a few updates, or needs work?",
        "Got it. What shape is the place in — pretty updated, decent, or could use some work?"
    ],
    price: [
        "Helpful — about what price range would make this worth it for you?",
        "Thanks. Rough ballpark on price you’d consider?"
    ],
    timing: [
        "And timing‑wise, are you thinking soon, a few months, or flexible?",
        "When would be ideal for you — this month, a bit later, or flexible?"
    ]
};

function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

function classifyCondition(text) {
    const t = (text || '').toLowerCase();
    if (/(turn.?key|move.?in|updated|renovat|mint|excellent|great shape|new)/.test(t)) return 'move-in ready';
    if (/(average|decent|some updates|could use updates|dated|older|okay)/.test(t)) return 'needs some updates';
    if (/(needs work|fixer|repairs|major|as.?is|bad|poor|rough)/.test(t)) return 'needs work';
    return 'unspecified';
}

function keywordHeuristics(text) {
	const t = (text || '').toLowerCase();
	if (/(do not call|don'?t call|stop calling|remove|wrong number|dnc|opt.?out)/.test(t)) return { type: 'dnc' };
	if (/(not.*selling|no interest|not interested|no thanks|stop|hang up)/.test(t)) return { type: 'not_interested' };
	if (/(call.*back|later|busy|another time|text me)/.test(t)) return { type: 'callback' };
	if (/(yes|maybe|depends|consider|thinking|open to|interested)/.test(t)) return { type: 'positive' };
    if (/(who are you|who is this|what.*company|who.*with|which.*agency|what.*team)/.test(t)) return { type: 'identity' };
	return { type: 'unknown' };
}

async function modelParse(step, transcript, state) {
	if (!client) return null;
    const sys = [
        "You are Vanessa, a warm, upbeat acquisitions assistant for a home-buying team.",
        "Speaking style: friendly, confident, lightly assertive; never robotic or pushy. Use contractions. Keep replies ≤ 2 sentences.",
        "Follow this flow: (1) Opening/Intent → (2) Discovery: condition → price → timing → (3) Handoff if qualified; else exit politely.",
        "If asked 'who are you', briefly explain: small local acquisitions team, buy direct (often cash), flexible timing.",
        "Within ~90 seconds determine intent; collect key details: owner status, condition, price ballpark, timing.",
        "Condition policy: capture ONE high-level condition label only (move-in ready / needs some updates / needs work), then move on. Do NOT ask follow-up repair lists.",
        "Turn-taking: acknowledge briefly before asking; one question at a time; short answers suitable for TTS; keep under 20 words when possible.",
        "Only end if they are not interested or request removal; otherwise continue the sequence. If busy → offer call back today or tomorrow (AM/PM).",
        "Output strictly as compact JSON with keys: type,nextStep,prompt,reason,when,stateUpdate (object with possible owner,condition,price,timing)."
    ].join(' ');
	const user = JSON.stringify({ step, transcript, state });
	try {
        const resp = await client.chat.completions.create({
            model: MODEL,
			messages: [
				{ role: 'system', content: sys },
				{ role: 'user', content: user }
			],
			temperature: 0.2
		});
        const text = resp.choices?.[0]?.message?.content || '{}';
        if (DEBUG) {
            console.log('[vanessa:modelParse] step/transcript', { step, transcript });
            console.log('[vanessa:modelParse] raw', text);
        }
		const jsonStart = text.indexOf('{');
		const jsonEnd = text.lastIndexOf('}');
		const json = JSON.parse(text.slice(jsonStart, jsonEnd + 1));
		return json;
	} catch (e) {
        if (DEBUG) console.log('[vanessa:modelParse] error -> fallback', e?.message || e);
		return null;
	}
}

async function decideNextAction({ step, transcript, state }) {
    // Basic signal from heuristics (used to override overly-conservative model endings)
    const h = keywordHeuristics(transcript);
    const model = await modelParse(step, transcript, state);
    if (model) {
        // trust but verify minimal fields
        if (model.stateUpdate && typeof model.stateUpdate === 'object') {
            // shallow sanitize
            model.stateUpdate = JSON.parse(JSON.stringify(model.stateUpdate));
        }
        if (DEBUG) console.log('[vanessa:decideNextAction] using OpenAI', model);

        // Guardrail: do NOT end unless explicit negative/dnc/callback signals are present
        const explicitNegative = h.type === 'not_interested' || h.type === 'dnc' || h.type === 'callback';
        if (model.type === 'end' && !explicitNegative) {
            if (DEBUG) console.log('[vanessa:decideNextAction] overriding end -> continue');
            // continue the flow deterministically based on current step
            if (step === 'intent') {
                return { type: 'ask', nextStep: 'condition', prompt: pick(PROMPTS.condition) };
            }
            if (step === 'price') {
                return { type: 'ask', nextStep: 'timing', stateUpdate: { price_guess: transcript }, prompt: pick(PROMPTS.timing) };
            }
            if (step === 'timing') {
                return { type: 'ask', nextStep: 'condition', stateUpdate: { timing: transcript }, prompt: pick(PROMPTS.condition) };
            }
            if (step === 'condition') {
                return { type: 'qualify_and_transfer', stateUpdate: { condition: transcript } };
            }
        }

        // Coerce unexpected model outputs into our known flow
        // Normalize nextStep 'discovery' -> 'condition'
        if (model.nextStep === 'discovery') model.nextStep = 'condition';
        const allowedTypes = new Set(['ask', 'qualify_and_transfer', 'dnc', 'not_interested', 'callback', 'end']);
        if (!allowedTypes.has(model.type)) {
            if (DEBUG) console.log('[vanessa:decideNextAction] coercing model.type', model.type);
            if (model.type === 'intent' || model.type === 'discovery') {
                return { type: 'ask', nextStep: 'condition', prompt: model.prompt || pick(PROMPTS.condition) };
            }
            // Default coercion: ask next logical step
            return { type: 'ask', nextStep: 'condition', prompt: pick(PROMPTS.condition) };
        }
        // If model says to ask but forgot prompt, supply a friendly default
        if (model.type === 'ask' && !model.prompt) {
            const ns = (model.nextStep || '').toString();
            const table = PROMPTS[ns] || PROMPTS.condition;
            model.prompt = pick(table);
        }
        return model;
    }
    // Heuristic fallback
    if (DEBUG) console.log('[vanessa:decideNextAction] heuristic', h);
    if (h.type === 'dnc') return { type: 'dnc', reason: 'do_not_call_requested' };
    if (h.type === 'not_interested') return { type: 'not_interested' };
    if (h.type === 'callback') return { type: 'callback', when: 'later' };
    if (h.type === 'identity') {
        // Brief identity answer then continue intent
        return { type: 'ask', nextStep: 'intent', prompt: pick(PROMPTS.identity) };
    }
    if (step === 'intent') {
        if (h.type === 'positive') {
            return { type: 'ask', nextStep: 'condition', prompt: pick(PROMPTS.condition) };
        }
        return { type: 'ask', nextStep: 'intent', prompt: pick(PROMPTS.intent) };
    }
    if (step === 'condition') {
        // classify to a single label and move on
        const label = classifyCondition(transcript);
        return { type: 'ask', nextStep: 'price', stateUpdate: { condition: label }, prompt: pick(PROMPTS.price) };
    }
    if (step === 'price') {
        return { type: 'ask', nextStep: 'timing', stateUpdate: { price_guess: transcript }, prompt: pick(PROMPTS.timing) };
    }
    if (step === 'timing') {
        return { type: 'qualify_and_transfer', stateUpdate: { timing: transcript } };
    }
	return { type: 'ask', nextStep: 'price', prompt: 'Could you share your ballpark price and ideal timing to sell?' };
}

module.exports = {
	decideNextAction
};


