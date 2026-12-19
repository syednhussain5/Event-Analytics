const express = require('express');
const router = express.Router();
const insights = require('../controllers/insightsController');
const authMiddleware = require('../middleware/auth');

router.use(authMiddleware);

router.get('/health', insights.getHealth);
router.get('/alerts', insights.getAlerts);
router.get('/recommendations', insights.getRecommendations);
router.get('/anomalies', insights.getAnomalies);
router.get('/events/:id/funnel', insights.getFunnel);
router.get('/events/:id/forecast', insights.getForecast);
router.get('/events/:id/participants.csv', insights.exportParticipants);

module.exports = router;
