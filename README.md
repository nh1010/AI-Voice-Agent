### 1) Prereqs
- Node 18+
- Twilio account with a voice-enabled phone number
- OpenAI API key (optional but recommended)
- Public tunnel (ngrok/Cloudflare Tunnel) for webhooks

### 2) Env setup
Create a `.env` in the project root (copy `ENV.EXAMPLE` to `.env` and fill values):

```
PORT=3000
BASE_URL=https://your-ngrok-domain.ngrok.io
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your_auth_token
TWILIO_CALLER_ID=
ACQ_LEAD_PHONE=
OPENAI_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OPENAI_MODEL=gpt-4o-mini
# Optional: ElevenLabs TTS
TTS_ELEVENLABS_ENABLED=false
ELEVENLABS_API_KEY=your_elevenlabs_key
ELEVENLABS_VOICE_ID=21m00Tcm4TlvDq8ikWAM
```

### 3) Run locally
```
npm run dev
```
App: `http://localhost:3000`

### 4) Expose via tunnel
```
ngrok http 3000
```
Update `.env` `BASE_URL` to the HTTPS URL (e.g., `https://abc123.ngrok.io`). Restart dev server if needed.

### 5) Twilio configuration
No Studio flow necessary. Use the dashboard to initiate outbound calls (server will feed TwiML).

Alternatively, you can test inbound by pointing your Twilio number's Voice webhook to:

- Voice URL (POST): `https://YOUR_BASE_URL/twilio/voice/intro`

### 6) Make a call
Open `http://localhost:3000` and use the form to start a call to an E.164 number (e.g., `+15551234567`).

### 7) Flow basics
- Opening: asks if owner and whether they’re considering selling
- Within 90s: capture price range, timing, condition
- Branches: not interested, call back later, do-not-call removal
- Qualified: creates a lead and warm transfers to `ACQ_LEAD_PHONE`
- If `OPENAI_API_KEY` is missing: uses keyword heuristics

### 8) Endpoints
- `POST /twilio/call` body: `{ to: "+1..." }` — creates outbound call using Twilio
- `POST /twilio/voice/intro` — initial TwiML greeting and gather
- `POST /twilio/voice/process?step=intent|price|timing|condition` — prompt processing
- `GET /api/leads` — list of in-memory leads (for demo only)

### 10) Model selection
- Default model: `gpt-4o-mini` (fast, good for short transactional flows)
- Override with `.env` `OPENAI_MODEL`, e.g. `gpt-4o`, `o3-mini` (slower, more reasoning)



