const calls = new Map();
const leads = [];

function getOrCreateCallState(callSid, initial = {}) {
	if (!callSid) return {};
	if (!calls.has(callSid)) {
		calls.set(callSid, { stage: 'intro', createdAt: new Date().toISOString(), ...initial });
	}
	return calls.get(callSid);
}

function updateCallState(callSid, updates) {
	if (!callSid) return;
	const prev = calls.get(callSid) || {};
	calls.set(callSid, { ...prev, ...updates });
}

function addLead(data) {
	const lead = {
		id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
		createdAt: new Date().toISOString(),
		...data
	};
	leads.push(lead);
	return lead;
}

function getAllLeads() {
	return leads.slice().reverse();
}

function logCallOutcome(callSid, outcome) {
	updateCallState(callSid, { outcome, completedAt: new Date().toISOString() });
}

module.exports = {
	getOrCreateCallState,
	updateCallState,
	addLead,
	getAllLeads,
	logCallOutcome
};


