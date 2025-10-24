const fs = require('fs');
const path = require('path');
const https = require('https');
require('dotenv').config();

const ENABLED = /^1|true|yes$/i.test(process.env.TTS_ELEVENLABS_ENABLED || '');
const API_KEY = process.env.ELEVENLABS_API_KEY || '';
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM'; // Rachel default
const OUTPUT_DIR = path.join(__dirname, '..', 'public', 'tts');

function ensureDir() {
    if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

function hash(text) {
    const crypto = require('crypto');
    return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
}

async function synthesize(text) {
    if (!ENABLED || !API_KEY) return null;
    ensureDir();
    const key = hash(text);
    const filePath = path.join(OUTPUT_DIR, `${key}.mp3`);
    const publicPath = `/public/tts/${key}.mp3`;
    if (fs.existsSync(filePath)) return publicPath;

    const payload = JSON.stringify({
        text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0.3, use_speaker_boost: true }
    });

    const options = {
        method: 'POST',
        hostname: 'api.elevenlabs.io',
        path: `/v1/text-to-speech/${VOICE_ID}`,
        headers: {
            'xi-api-key': API_KEY,
            'Content-Type': 'application/json',
            'Accept': 'audio/mpeg',
            'Content-Length': Buffer.byteLength(payload)
        }
    };

    await new Promise((resolve, reject) => {
        const req = https.request(options, (res) => {
            if (res.statusCode !== 200) {
                const chunks = [];
                res.on('data', (d) => chunks.push(d));
                res.on('end', () => reject(new Error(`TTS failed ${res.statusCode}: ${Buffer.concat(chunks).toString('utf8')}`)));
                return;
            }
            const ws = fs.createWriteStream(filePath);
            res.pipe(ws);
            ws.on('finish', () => resolve());
            ws.on('error', reject);
        });
        req.on('error', reject);
        req.write(payload);
        req.end();
    });

    return publicPath;
}

module.exports = { synthesize, ENABLED };




