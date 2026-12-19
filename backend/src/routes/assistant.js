const express = require('express');
const router = express.Router();
const assistant = require('../controllers/assistantController');
const authMiddleware = require('../middleware/auth');
const rateLimit = require('../middleware/rateLimit');

router.use(authMiddleware);

router.post('/chat', rateLimit({ windowMs: 60_000, max: Number(process.env.ASSISTANT_RATE_LIMIT || 20) }), assistant.chat);
router.get('/history', assistant.history);
router.delete('/history', assistant.clearHistory);
router.post('/messages/:id/feedback', assistant.feedback);
router.get('/suggestions', assistant.suggestions);
router.get('/status', assistant.status);
router.get('/stats', assistant.stats);

module.exports = router;
