const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
require('dotenv').config();

const twilioRoutes = require('./twilio');
const leads = require('./leads');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(bodyParser.urlencoded({ extended: false }));
app.use(bodyParser.json());

app.use('/public', express.static(path.join(__dirname, '..', 'public')));

// Health check
app.get('/health', (req, res) => {
	res.json({ ok: true });
});

// Dashboard view
app.get('/', (req, res) => {
	res.sendFile(path.join(__dirname, '..', 'views', 'index.html'));
});

// Leads API
app.get('/api/leads', (req, res) => {
	res.json(leads.getAllLeads());
});

app.post('/api/leads', (req, res) => {
	const lead = leads.addLead(req.body || {});
	res.json(lead);
});

// Twilio routes
app.use('/twilio', twilioRoutes);

app.listen(PORT, () => {
	console.log(`Server listening on http://localhost:${PORT}`);
});


