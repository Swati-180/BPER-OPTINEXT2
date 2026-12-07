/**
 * azure_mongo_diagnostics.js
 * Comprehensive Azure-native diagnostic script for MongoDB Atlas connection.
 * Executes in strict order:
 * 1. Configuration check (redacted)
 * 2. DNS & SRV resolution
 * 3. TCP connectivity to all replica set hosts on port 27017
 * 4. TLS handshake and certificate verification
 * 5. Native MongoDB authentication & ping command
 * 6. Replica set discovery & primary election inspection
 * 7. Comprehensive error capture (TopologyDescription, per-server errors, codes)
 */

const dns = require('dns').promises;
const net = require('net');
const tls = require('tls');
const mongoose = require('mongoose');
const { MongoClient } = mongoose.mongo;

// Helper to sanitize any credential from string
function sanitize(str) {
  if (!str) return str;
  return String(str)
    .replace(/:([^:@]{4})[^:@]*@/, ':****@')
    .replace(/mongodb\+srv:\/\/[^@]+@/, 'mongodb+srv://****:****@')
    .replace(/password=[^&]+/i, 'password=****');
}

async function runDiagnostics() {
  console.log('================================================================');
  console.log('       AZURE CONTAINER APPS -> MONGODB ATLAS DIAGNOSTICS        ');
  console.log('================================================================\n');

  const rawUri = process.env.MONGODB_URI || '';
  const results = {
    step1_config: { status: 'PENDING' },
    step2_dns: { status: 'PENDING' },
    step3_tcp: { status: 'PENDING' },
    step4_tls: { status: 'PENDING' },
    step5_auth_ping: { status: 'PENDING' },
    step6_replica_set: { status: 'PENDING' }
  };

  // -------------------------------------------------------------
  // TEST 1: Production MongoDB Configuration Verification
  // -------------------------------------------------------------
  console.log('[TEST 1] Verifying MongoDB Configuration...');
  if (!rawUri) {
    results.step1_config = { status: 'FAILED', error: 'MONGODB_URI is not set in environment.' };
    console.error('❌ MONGODB_URI is MISSING.');
    return finish(results);
  }

  let parsedHost = '';
  let parsedDb = '';
  let hasUser = false;
  let hasPassword = false;

  try {
    const isSrv = rawUri.startsWith('mongodb+srv://');
    const cleaned = rawUri.replace('mongodb+srv://', 'http://').replace('mongodb://', 'http://');
    const u = new URL(cleaned);
    parsedHost = u.hostname;
    parsedDb = u.pathname ? u.pathname.replace(/^\//, '').split('?')[0] : '';
    hasUser = Boolean(u.username);
    hasPassword = Boolean(u.password);

    results.step1_config = {
      status: 'PASSED',
      protocol: isSrv ? 'mongodb+srv' : 'mongodb',
      clusterHost: parsedHost,
      database: parsedDb,
      hasUsername: hasUser,
      hasPassword: hasPassword,
      redactedUri: sanitize(rawUri)
    };
    console.log(`✔ Protocol: ${results.step1_config.protocol}`);
    console.log(`✔ Cluster Host: ${parsedHost}`);
    console.log(`✔ Target Database: ${parsedDb || '(default)'}`);
    console.log(`✔ Credentials Present: username=${hasUser}, password=${hasPassword}`);
    console.log(`✔ Redacted URI: ${results.step1_config.redactedUri}\n`);
  } catch (err) {
    results.step1_config = { status: 'FAILED', error: sanitize(err.message) };
    console.error(`❌ Failed to parse MONGODB_URI: ${sanitize(err.message)}`);
    return finish(results);
  }

  // -------------------------------------------------------------
  // TEST 2: DNS & SRV Resolution
  // -------------------------------------------------------------
  console.log('[TEST 2] Verifying DNS and SRV Resolution from Azure...');
  const srvDomain = `_mongodb._tcp.${parsedHost}`;
  let shardTargets = [];

  try {
    const srvRecords = await dns.resolveSrv(srvDomain);
    console.log(`✔ SRV lookup for ${srvDomain} returned ${srvRecords.length} targets:`);

    for (const r of srvRecords) {
      console.log(`  - Target: ${r.name}:${r.port} (weight: ${r.weight}, priority: ${r.priority})`);
      try {
        const aRecords = await dns.resolve4(r.name);
        console.log(`    A Records: ${aRecords.join(', ')}`);
        shardTargets.push({ host: r.name, port: r.port, ips: aRecords });
      } catch (aErr) {
        console.warn(`    ⚠️ A record resolution failed for ${r.name}: ${aErr.message}`);
        shardTargets.push({ host: r.name, port: r.port, ips: [] });
      }
    }

    results.step2_dns = {
      status: 'PASSED',
      srvQuery: srvDomain,
      targets: shardTargets
    };
    console.log('');
  } catch (srvErr) {
    results.step2_dns = {
      status: 'FAILED',
      srvQuery: srvDomain,
      error: srvErr.code || srvErr.message
    };
    console.error(`❌ SRV DNS Resolution failed for ${srvDomain}: ${srvErr.code || srvErr.message}\n`);
    return finish(results);
  }

  // -------------------------------------------------------------
  // TEST 3: TCP Socket Connectivity to ALL Replica-Set Hosts
  // -------------------------------------------------------------
  console.log('[TEST 3] Verifying TCP Connectivity to Port 27017 on All Hosts...');
  const tcpResults = [];
  let allTcpPassed = true;

  for (const target of shardTargets) {
    for (const ip of (target.ips.length ? target.ips : [target.host])) {
      const tcpOutcome = await testTcpConnection(ip, target.port, 5000);
      tcpResults.push({ host: target.host, ip, port: target.port, ...tcpOutcome });
      if (!tcpOutcome.connected) {
        allTcpPassed = false;
        console.error(`❌ TCP connection to ${ip}:${target.port} (${target.host}) FAILED: ${tcpOutcome.error}`);
      } else {
        console.log(`✔ TCP connected to ${ip}:${target.port} in ${tcpOutcome.durationMs}ms`);
      }
    }
  }

  results.step3_tcp = {
    status: allTcpPassed ? 'PASSED' : 'FAILED',
    details: tcpResults
  };
  console.log('');

  if (!allTcpPassed) {
    console.error('❌ TCP Connectivity test failed. One or more shard endpoints rejected or dropped connection.\n');
  }

  // -------------------------------------------------------------
  // TEST 4: TLS Handshake & Certificate Verification
  // -------------------------------------------------------------
  console.log('[TEST 4] Verifying TLS Handshake & Certificate Authority Validation...');
  const tlsResults = [];
  let allTlsPassed = true;

  for (const target of shardTargets) {
    const tlsOutcome = await testTlsHandshake(target.host, target.port, 7000);
    tlsResults.push({ host: target.host, port: target.port, ...tlsOutcome });
    if (!tlsOutcome.tlsSuccess) {
      allTlsPassed = false;
      console.error(`❌ TLS Handshake with ${target.host}:${target.port} FAILED: ${tlsOutcome.error}`);
    } else {
      console.log(`✔ TLS Handshake with ${target.host}:${target.port} SUCCEEDED (${tlsOutcome.protocol}, ${tlsOutcome.cipher})`);
      console.log(`    Authorized: ${tlsOutcome.authorized}, Valid To: ${tlsOutcome.validTo}`);
    }
  }

  results.step4_tls = {
    status: allTlsPassed ? 'PASSED' : 'FAILED',
    details: tlsResults
  };
  console.log('');

  // -------------------------------------------------------------
  // TEST 5 & 6 & 7: MongoDB Client Auth, Ping & Replica Set Inspection
  // -------------------------------------------------------------
  console.log('[TEST 5, 6, 7] Testing MongoDB Wire Protocol Authentication & Topology Discovery...');
  let client;
  try {
    client = new MongoClient(rawUri, {
      serverSelectionTimeoutMS: 15000,
      connectTimeoutMS: 10000
    });

    console.log('Connecting with native MongoDB driver (15s serverSelectionTimeout)...');
    const startMs = Date.now();
    await client.connect();
    const connectMs = Date.now() - startMs;
    console.log(`✔ Connected to cluster topology in ${connectMs}ms.`);

    const adminDb = client.db('admin');
    const pingRes = await adminDb.command({ ping: 1 });
    console.log(`✔ Command 'ping' succeeded:`, pingRes);

    results.step5_auth_ping = {
      status: 'PASSED',
      pingResponse: pingRes,
      durationMs: connectMs
    };

    // Check target database access
    if (parsedDb) {
      const targetDb = client.db(parsedDb);
      const collections = await targetDb.listCollections().toArray();
      console.log(`✔ Successfully listed collections in ${parsedDb}: found ${collections.length} collections.`);
    }

    // Inspect Replica Set Topology
    const topology = client.topology ? client.topology.description : null;
    const servers = topology && topology.servers ? Object.fromEntries(
      Array.from(topology.servers.entries()).map(([addr, s]) => [addr, {
        type: s.type,
        address: s.address,
        electionId: s.electionId ? String(s.electionId) : undefined,
        setVersion: s.setVersion
      }])
    ) : {};

    results.step6_replica_set = {
      status: 'PASSED',
      topologyType: topology ? topology.type : 'Unknown',
      setName: topology ? topology.setName : 'Unknown',
      servers
    };
    console.log(`✔ Topology Type: ${results.step6_replica_set.topologyType}, Set Name: ${results.step6_replica_set.setName}`);
    console.log('Servers in topology:');
    for (const [addr, info] of Object.entries(servers)) {
      console.log(`  - ${addr}: ${info.type}`);
    }
    console.log('');

  } catch (driverErr) {
    console.error(`❌ MongoDB Driver Connection FAILED!`);
    console.error(`   Name: ${driverErr.name}`);
    console.error(`   Code: ${driverErr.code}`);
    console.error(`   Message: ${sanitize(driverErr.message)}`);

    const serverErrors = {};
    if (driverErr.reason && driverErr.reason.servers) {
      for (const [addr, s] of driverErr.reason.servers.entries()) {
        serverErrors[addr] = {
          type: s.type,
          error: s.error ? sanitize(s.error.message) : 'None'
        };
        console.error(`   -> Server [${addr}]: type=${s.type}, error=${serverErrors[addr].error}`);
      }
    }

    results.step5_auth_ping = {
      status: 'FAILED',
      errorName: driverErr.name,
      errorCode: driverErr.code,
      message: sanitize(driverErr.message),
      topologyType: driverErr.reason ? driverErr.reason.type : undefined,
      setName: driverErr.reason ? driverErr.reason.setName : undefined,
      serverErrors
    };
    results.step6_replica_set = {
      status: 'SKIPPED_DUE_TO_CONNECT_FAILURE'
    };
  } finally {
    if (client) {
      await client.close().catch(() => {});
    }
  }

  finish(results);
}

function testTcpConnection(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      if (settled) return;
      settled = true;
      const durationMs = Date.now() - start;
      socket.destroy();
      resolve({ connected: true, durationMs });
    });

    socket.on('timeout', () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ connected: false, error: `ETIMEDOUT (exceeded ${timeoutMs}ms)` });
    });

    socket.on('error', (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ connected: false, error: err.code || err.message });
    });

    socket.connect(port, host);
  });
}

function testTlsHandshake(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;

    const socket = tls.connect({
      host,
      port,
      servername: host,
      timeout: timeoutMs,
      rejectUnauthorized: true
    }, () => {
      if (settled) return;
      settled = true;
      const cipher = socket.getCipher();
      const cert = socket.getPeerCertificate();
      const protocol = socket.getProtocol();
      const authorized = socket.authorized;
      const durationMs = Date.now() - start;
      socket.end();
      resolve({
        tlsSuccess: true,
        protocol,
        cipher: cipher ? cipher.name : 'Unknown',
        authorized,
        validTo: cert ? cert.valid_to : 'Unknown',
        subjectCN: cert && cert.subject ? cert.subject.CN : 'Unknown',
        durationMs
      });
    });

    socket.on('timeout', () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ tlsSuccess: false, error: `TLS Handshake timeout (${timeoutMs}ms)` });
    });

    socket.on('error', (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ tlsSuccess: false, error: err.code || err.message });
    });
  });
}

function finish(results) {
  console.log('================================================================');
  console.log('                    FINAL DIAGNOSTIC SUMMARY                    ');
  console.log('================================================================');
  console.log(JSON.stringify(results, null, 2));
  console.log('================================================================\n');

  // Determine exact failing layer
  if (results.step1_config.status === 'FAILED') {
    console.log('EXACT_FAILING_LAYER: LAYER 1 - CONFIGURATION');
  } else if (results.step2_dns.status === 'FAILED') {
    console.log('EXACT_FAILING_LAYER: LAYER 2 - DNS_SRV');
  } else if (results.step3_tcp.status === 'FAILED') {
    console.log('EXACT_FAILING_LAYER: LAYER 3 - TCP_NETWORK');
  } else if (results.step4_tls.status === 'FAILED') {
    console.log('EXACT_FAILING_LAYER: LAYER 4 - TLS_HANDSHAKE');
  } else if (results.step5_auth_ping.status === 'FAILED') {
    if (results.step5_auth_ping.errorName === 'MongoServerSelectionError') {
      console.log('EXACT_FAILING_LAYER: LAYER 6 - REPLICA_SET_SELECTION');
    } else if (results.step5_auth_ping.message && results.step5_auth_ping.message.includes('Authentication failed')) {
      console.log('EXACT_FAILING_LAYER: LAYER 5 - AUTHENTICATION');
    } else {
      console.log('EXACT_FAILING_LAYER: LAYER 5_7 - DRIVER_CONNECT');
    }
  } else {
    console.log('EXACT_FAILING_LAYER: NONE (ALL DIAGNOSTIC PROBES PASSED)');
  }
}

runDiagnostics().catch(e => {
  console.error('Fatal diagnostic probe error:', sanitize(e.message));
  process.exit(1);
});
