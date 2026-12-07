const path = require('path');
const fs = require('fs');
const express = require('express');
const compression = require('compression');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');

// Load environment variables before any application routes or controllers are required
// Explicitly check server/.env, parent .env, and cwd .env to guarantee resolution regardless of launch directory
const envCandidates = [
  path.resolve(__dirname, '.env'),
  path.resolve(__dirname, '../.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'server/.env'),
  path.resolve(process.cwd(), 'BPER-OPTINEXT2/server/.env')
];
for (const envPath of envCandidates) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

// Startup configuration validation for JWT signing secret
if (!process.env.JWT_SECRET || !process.env.JWT_SECRET.trim()) {
  console.error('CRITICAL CONFIGURATION ERROR: JWT_SECRET environment variable is missing or empty.');
  console.error('Please configure JWT_SECRET in server/.env or your deployment environment variables.');
  process.exit(1);
}

const authRoutes = require('./routes/auth');
const analysisRoutes = require('./routes/analysis');
const wdtRoutes = require('./routes/wdt');
const fitmentRoutes = require('./routes/fitment');
const taxonomyRoutes = require('./routes/taxonomy');
const reportRoutes = require('./routes/reports');
const activitiesRoutes = require('./routes/activities');
const exportRoutes = require('./routes/export');
const inviteRoutes = require('./routes/invite');
const adminWhitelistRoutes = require('./routes/adminWhitelist');
const configRoutes = require('./routes/config');
const companyRoutes = require('./routes/company');
const projectRoutes = require('./routes/project');

const app = express();

const DEFAULT_PORT = Number.parseInt(process.env.PORT || '5000', 10);
const MAX_PORT_RETRIES = 10;

// Middleware
const { correlationIdMiddleware, errorHandler, notFoundHandler } = require('./middleware/apiErrorHandler');

app.use(correlationIdMiddleware);

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:5173',
];
if (process.env.CORS_ORIGIN) {
  const origins = process.env.CORS_ORIGIN.split(',').map(o => o.trim());
  allowedOrigins.push(...origins);
}
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
}));
// High-performance gzip/brotli compression for JSON responses over 1 KB
app.use(compression({
  level: 6,
  threshold: 1024,
  filter: (req, res) => {
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  }
}));
app.use(express.json({ limit: '10mb' }));

// Health check endpoint for container readiness and deployment verification
app.get('/api/health', (req, res) => {
  const isHealthy = mongoose.connection.readyState === 1;
  return res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'ok' : 'degraded',
    database: isHealthy ? 'connected' : 'disconnected',
    readyState: mongoose.connection.readyState,
    timestamp: new Date().toISOString()
  });
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/analysis', analysisRoutes);
app.use('/api/wdt', wdtRoutes);
app.use('/api/fitment', fitmentRoutes);
app.use('/api/taxonomy', taxonomyRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/activities', activitiesRoutes);
app.use('/api/activity-requests', require('./routes/activityRequests'));
app.use('/api/export', exportRoutes);
app.use('/api/invite', inviteRoutes);
app.use('/api/admin-whitelist', adminWhitelistRoutes);
app.use('/api/config', configRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/projects', projectRoutes);

// Centralized error handling and 404 handler
app.use('/api/*', notFoundHandler);
app.use(errorHandler);

async function startServer() {
  const fs = require('fs');
  const path = require('path');
  const localTestInfo = path.join(__dirname, '.local_test_db.json');

  let mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/bper';

  if (fs.existsSync(localTestInfo)) {
    try {
      const { uri, dbName } = JSON.parse(fs.readFileSync(localTestInfo, 'utf-8'));
      if (uri && (uri.startsWith('mongodb://127.0.0.1:27018') || uri.startsWith('mongodb://localhost:27018'))) {
        mongoUri = uri.endsWith('/') ? `${uri}${dbName || 'bper_isolated_local_test'}` : `${uri}/${dbName || 'bper_isolated_local_test'}`;
        console.log(`[ISOLATION MODE] Connecting exclusively to verified isolated local test DB: ${mongoUri}`);
      }
    } catch (e) {
      console.warn('Could not read .local_test_db.json, falling back to MONGODB_URI.');
    }
  }

  try {
    console.log(`Connecting to MongoDB at: ${mongoUri.replace(/:([^:@]{4})[^:@]*@/, ':****@')}...`);
    await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
    console.log('Connected to MongoDB successfully.');
  } catch (err) {
    if (process.env.NODE_ENV === 'production' || process.env.ALLOW_INMEMORY_FALLBACK !== 'true') {
      console.error('CRITICAL: Primary MongoDB connection failed. Refusing silent in-memory fallback (set ALLOW_INMEMORY_FALLBACK=true for isolated local QA).', err?.message || err);
      process.exit(1);
    }
    console.log('Primary MongoDB connection failed. Attempting In-Memory fallback for local development...');
    try {
      const { MongoMemoryServer } = require('mongodb-memory-server');
      const mongoServer = await MongoMemoryServer.create();
      mongoUri = mongoServer.getUri();
      process.env.MONGODB_URI = mongoUri; 
      await mongoose.connect(mongoUri, { autoIndex: false });
      console.log('Connected to In-Memory MongoDB.');
      
      const { seed } = require('./seed_bper');
      console.log('Seeding in-memory database...');
      await seed();
    } catch (fallbackErr) {
      console.error('CRITICAL: Could not connect to primary DB and mongodb-memory-server is not available.');
      console.error('Fallback error:');
      console.error(fallbackErr && fallbackErr.stack ? fallbackErr.stack : fallbackErr);
      console.error('Please check your MONGODB_URI in .env or run "npm install" in the server directory.');
      process.exit(1);
    }
  }

  const startListening = (port, retriesLeft) => {
    const server = app.listen(port, () => {
      console.log(`Server running on port ${port}`);
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && retriesLeft > 0) {
        console.warn(`Port ${port} is already in use. Trying ${port + 1}...`);
        startListening(port + 1, retriesLeft - 1);
        return;
      }

      console.error(`Failed to start server on port ${port}: ${err.message}`);
      process.exit(1);
    });
  };

  startListening(DEFAULT_PORT, MAX_PORT_RETRIES);
}

startServer();
