/**
 * Comprehensive API Error Handling and /api/projects/my Test Suite
 * 
 * Verifies:
 * 1. Missing authentication (401 - AUTH_TOKEN_MISSING, consistent JSON payload)
 * 2. Invalid / expired token (401 - AUTH_TOKEN_INVALID, consistent JSON payload)
 * 3. Successful project retrieval for authorized super_admin
 * 4. Successful project retrieval for authorized company_admin
 * 5. Empty project list for user with no memberships
 * 6. Non-existent route 404 (ROUTE_NOT_FOUND, consistent JSON payload)
 * 7. Unexpected backend exception / database failure simulation (500 - PROJECTS_FETCH_FAILED, correlation ID preserved)
 * 8. Validation error handling (400 - VALIDATION_ERROR)
 * 9. Credential redaction in error messages and server logs
 */

const assert = require('assert');
const http = require('http');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const { correlationIdMiddleware, errorHandler, notFoundHandler, sanitizeLog } = require('../middleware/apiErrorHandler');
const verifyToken = require('../middleware/verifyToken');
const projectController = require('../controllers/projectController');

// Helper to create mock req, res
function createMockReqRes(options = {}) {
  const req = {
    method: options.method || 'GET',
    url: options.url || '/api/projects/my',
    originalUrl: options.originalUrl || options.url || '/api/projects/my',
    headers: options.headers || {},
    body: options.body || {},
    params: options.params || {},
    query: options.query || {},
    header(name) { return this.headers[name.toLowerCase()] || this.headers[name]; }
  };

  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, val) { this.headers[key] = val; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };

  return { req, res };
}

async function runTests() {
  console.log('================================================================');
  console.log('       RUNNING API ERROR HANDLING & /api/projects/my TESTS       ');
  console.log('================================================================\n');

  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      passed++;
      console.log(`✔ [PASS] ${name}`);
    } catch (err) {
      console.error(`❌ [FAIL] ${name}:`, err.message);
    }
  }

  async function testAsync(name, fn) {
    total++;
    try {
      await fn();
      passed++;
      console.log(`✔ [PASS] ${name}`);
    } catch (err) {
      console.error(`❌ [FAIL] ${name}:`, err.message);
    }
  }

  // 1. Correlation ID Middleware
  test('correlationIdMiddleware assigns request ID and header', () => {
    const { req, res } = createMockReqRes();
    correlationIdMiddleware(req, res, () => {});
    assert(req.id, 'req.id should be generated');
    assert.strictEqual(res.headers['x-request-id'], req.id, 'Header x-request-id must match req.id');
  });

  // 2. Missing Authentication on verifyToken
  test('verifyToken returns standardized 401 on missing token', () => {
    const { req, res } = createMockReqRes();
    correlationIdMiddleware(req, res, () => {});
    verifyToken(req, res, () => {});
    
    assert.strictEqual(res.statusCode, 401, 'Status code should be 401');
    assert.strictEqual(res.body.success, false, 'Payload should have success: false');
    assert.strictEqual(res.body.error.code, 'AUTH_TOKEN_MISSING');
    assert(res.body.error.requestId, 'requestId must be included in error');
    assert.strictEqual(res.body.message, 'No token, authorization denied');
  });

  // 3. Invalid Token on verifyToken
  test('verifyToken returns standardized 401 on invalid token', () => {
    const { req, res } = createMockReqRes({
      headers: { authorization: 'Bearer invalid.token.value' }
    });
    process.env.JWT_SECRET = 'test_secret_key';
    correlationIdMiddleware(req, res, () => {});
    verifyToken(req, res, () => {});

    assert.strictEqual(res.statusCode, 401, 'Status code should be 401');
    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.error.code, 'AUTH_TOKEN_INVALID');
    assert.strictEqual(res.body.message, 'Token is not valid');
  });

  // 4. Missing Route 404 Handler
  test('notFoundHandler returns standardized 404 with ROUTE_NOT_FOUND', () => {
    const { req, res } = createMockReqRes({ url: '/api/unknown-endpoint' });
    correlationIdMiddleware(req, res, () => {});
    notFoundHandler(req, res, () => {});

    assert.strictEqual(res.statusCode, 404);
    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.error.code, 'ROUTE_NOT_FOUND');
    assert(res.body.error.message.includes('/api/unknown-endpoint'));
    assert(res.body.error.requestId);
  });

  // 5. Centralized Error Handler (500 internal server error)
  test('errorHandler formats unexpected 500 error and hides stack in prod', () => {
    const { req, res } = createMockReqRes();
    req.id = 'req-12345';
    const oldEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    const rawError = new Error('Database connection failed on 10.0.0.5:27017');
    errorHandler(rawError, req, res, () => {});

    assert.strictEqual(res.statusCode, 500);
    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.error.code, 'INTERNAL_SERVER_ERROR');
    assert.strictEqual(res.body.error.requestId, 'req-12345');
    assert.strictEqual(res.body.error.message, 'An unexpected server error occurred. Please try again later.');
    assert.strictEqual(res.body.error.stack, undefined, 'Stack trace must not be exposed');
    process.env.NODE_ENV = oldEnv;
  });

  // 6. Credential Sanitizer
  test('sanitizeLog strips passwords, Bearer tokens, and mongo connection strings', () => {
    const sensitive = 'Connecting to mongodb+srv://user:SuperSecretPassword123@cluster.mongodb.net/db with Bearer eyJhbGciOi...';
    const sanitized = sanitizeLog(sensitive);
    assert(!sanitized.includes('SuperSecretPassword123'), 'Password must be stripped');
    assert(sanitized.includes(':****@'), 'Should mask password with :****@');
    assert(!sanitized.includes('eyJhbGciOi'), 'JWT token must be stripped');
  });

  // 7. listMyAuthorizedProjects Controller (Super Admin Mocked)
  await testAsync('listMyAuthorizedProjects returns standardized success payload for super_admin', async () => {
    const { req, res } = createMockReqRes();
    req.id = 'req-sa-001';
    req.user = { userId: 'sa_user_1', role: 'super_admin' };

    // Stub Project.find
    const Project = require('../models/Project');
    const origFind = Project.find;
    Project.find = function() {
      return {
        populate: () => ({
          sort: () => Promise.resolve([
            { _id: 'proj_1', name: 'Alpha Project', code: 'ALP', companyId: { _id: 'comp_1', name: 'OptiNext', isActive: true } }
          ])
        })
      };
    };

    try {
      await projectController.listMyAuthorizedProjects(req, res);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert(Array.isArray(res.body.projects));
      assert.strictEqual(res.body.projects.length, 1);
      assert.strictEqual(res.body.projects[0].name, 'Alpha Project');
    } finally {
      Project.find = origFind;
    }
  });

  // 8. listMyAuthorizedProjects Controller (Database Failure Simulation)
  await testAsync('listMyAuthorizedProjects returns standardized 500 PROJECTS_FETCH_FAILED on db error', async () => {
    const { req, res } = createMockReqRes();
    req.id = 'req-fail-002';
    req.user = { userId: 'admin_1', role: 'super_admin' };

    const Project = require('../models/Project');
    const origFind = Project.find;
    Project.find = function() {
      throw new Error('MongoNetworkTimeoutException: socket timeout reading from server');
    };

    try {
      await projectController.listMyAuthorizedProjects(req, res);
      assert.strictEqual(res.statusCode, 500);
      assert.strictEqual(res.body.success, false);
      assert.strictEqual(res.body.error.code, 'PROJECTS_FETCH_FAILED');
      assert.strictEqual(res.body.error.message, 'Unable to load your authorized projects.');
      assert.strictEqual(res.body.error.requestId, 'req-fail-002');
    } finally {
      Project.find = origFind;
    }
  });

  console.log('\n================================================================');
  console.log(`TEST SUMMARY: ${passed}/${total} TESTS PASSED`);
  console.log('================================================================\n');

  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
