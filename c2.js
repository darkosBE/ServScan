// Fetches dependencies and inits variables
const config = require('./config.json');
const path = require('path');
const fs = require('fs');
const tar = require('tar');
const maxmind = require('maxmind');
const minecraftData = require('minecraft-data');
const { ping, bedrockPing, authCheck } = require('./ping.js');
const { MongoClient } = require('mongodb');

// MongoDB setup
const mongoUri = 'mongodb+srv://siresirol937:0gjOO6LUexKZLyUQ@cluster0.rabuteq.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0';
let mongoClient;
let db;
let rescannedServersCollection;

async function connectMongoDB() {
  try {
    mongoClient = new MongoClient(mongoUri);
    await mongoClient.connect();
    db = mongoClient.db('minecraft_scanner');
    rescannedServersCollection = db.collection('rescanned_servers');
    console.log('Connected to MongoDB');
    
    // Create indexes for better performance
    await rescannedServersCollection.createIndex({ ip: 1, port: 1 });
    await rescannedServersCollection.createIndex({ lastSeen: -1 });
  } catch (err) {
    console.error('Error connecting to MongoDB:', err);
    throw err;
  }
}

let pool;
if (config.java.postgres || config.bedrock.postgres) {
  const pg = require('pg');
  pool = new pg.Pool({
    host: config.postgres.host,
    port: config.postgres.port,
    user: config.postgres.user,
    password: config.postgres.password,
    database: config.postgres.database,
    max: config.postgres.maxConnections,
    ssl: {
      require: true,
      rejectUnauthorized: false
    }
  });
}

let lastAuth = 0;
try {
  let data = fs.readFileSync('./lastAuth');
  if (data?.length == 8) lastAuth = Number(data.readBigUint64BE());
  else {
    console.error('Deleting corrupted lastAuth file');
    fs.unlinkSync('./lastAuth');
  }
} catch (err) {}

function cleanDescription(description) {
  if (description == null) return null;
  if (typeof description == 'string') return cleanDescription({ text: description });
  if (typeof description != 'object') return String(description);
  if (Array.isArray(description)) return description.reduce((a, b) => a + cleanDescription(b), '');

  let newDescription = String(description.text == null ? '' : description.text) + String(description.translate == null ? '' : description.translate) + (description.extra || []).reduce((a, b) => a + cleanDescription(b), '');
  description = '';
  for (let i = 0; i < newDescription.length; i++) {
    if (newDescription[i] == '§') i++;
    else description += newDescription[i];
  }
  return description;
}

async function extractTar(buf, dir) {
  const tmpName = `mmdb_${Date.now()}_${Math.random().toString(36).slice(2)}.tar.gz`;
  const tmpPath = path.join(__dirname, tmpName);

  await fs.promises.writeFile(tmpPath, buf);

  try {
    const filter = (entryPath) => entryPath.endsWith('.mmdb');
    await tar.x({
      file: tmpPath,
      cwd: dir,
      strip: 1,
      filter
    });
  } finally {
    await fs.promises.unlink(tmpPath).catch(() => {});
  }
}

async function updateMaxmind() {
  let lastUpdate = fs.statSync('GeoLite2-City.mmdb').mtimeMs;
  let response = await fetch('https://download.maxmind.com/geoip/databases/GeoLite2-City/download?suffix=tar.gz', {
    method: 'HEAD',
    headers: {
      Authorization: `Basic ${btoa(`${config.maxmind.userId}:${config.maxmind.licenseKey}`)}`
    }
  });

  if (response.status != 200) return console.error(`Error fetching MaxMind database (code ${response.status})`);

  let newUpdate = new Date(response.headers.get('last-modified')).getTime();

  if (newUpdate > lastUpdate) {
    let city = await fetch('https://download.maxmind.com/geoip/databases/GeoLite2-City/download?suffix=tar.gz', {
      method: 'GET',
      headers: {
        Authorization: `Basic ${btoa(`${config.maxmind.userId}:${config.maxmind.licenseKey}`)}`
      }
    });

    if (city.status == 200) {
      let buf = Buffer.from(await city.arrayBuffer());
      await extractTar(buf, '.');
    } else return console.error(`Error fetching MaxMind database (code ${city.status})`);
  }

  lastUpdate = fs.statSync('GeoLite2-ASN.mmdb').mtimeMs;
  response = await fetch('https://download.maxmind.com/geoip/databases/GeoLite2-City/download?suffix=tar.gz', {
    method: 'HEAD',
    headers: {
      Authorization: `Basic ${btoa(`${config.maxmind.userId}:${config.maxmind.licenseKey}`)}`
    }
  });

  if (response.status != 200) return console.error(`Error fetching MaxMind database (code ${response.status})`);

  newUpdate = new Date(response.headers.get('last-modified')).getTime();

  if (newUpdate > lastUpdate) {
    let asn = await fetch('https://download.maxmind.com/geoip/databases/GeoLite2-ASN/download?suffix=tar.gz', {
      method: 'GET',
      headers: {
        Authorization: `Basic ${btoa(`${config.maxmind.userId}:${config.maxmind.licenseKey}`)}`
      }
    });

    if (asn.status == 200) {
      let buf = Buffer.from(await asn.arrayBuffer());
      await extractTar(buf, '.');
    } else return console.error(`Error fetching MaxMind database (code ${asn.status})`);
  }
}

function compareArray(a1, a2) {
  for (let i = 0; i < a1.length; i++)
    if (a1[i] != a2[i]) return false;
  return true;
}

async function storeInMongoDB(serverData, game) {
  try {
    const document = {
      ip: serverData.ip,
      port: serverData.port,
      game: game, // 'java' or 'bedrock'
      lastSeen: new Date(serverData.lastSeen * 1000),
      scannedAt: new Date(),
      version: serverData.version,
      protocol: serverData.protocol,
      description: serverData.description,
      rawDescription: serverData.rawDescription,
      playerCount: serverData.playerCount,
      playerLimit: serverData.playerLimit,
      players: serverData.players,
      hasFavicon: serverData.hasFavicon,
      hasForgeData: serverData.hasForgeData,
      enforcesSecureChat: serverData.enforcesSecureChat,
      cracked: serverData.cracked,
      geo: serverData.geo,
      org: serverData.org,
      // Bedrock-specific fields
      education: serverData.education,
      gameMode: serverData.gameMode,
      modeId: serverData.modeId,
      description2: serverData.description2,
      rawDescription2: serverData.rawDescription2
    };

    // Remove undefined fields
    Object.keys(document).forEach(key => 
      document[key] === undefined && delete document[key]
    );

    await rescannedServersCollection.updateOne(
      { ip: serverData.ip, port: serverData.port, game: game },
      { 
        $set: document,
        $setOnInsert: { firstDiscovered: new Date() }
      },
      { upsert: true }
    );

    if (config.writeLogs) {
      console.log(`[${game}] Stored in MongoDB: ${serverData.ip}:${serverData.port}`);
    }
  } catch (err) {
    console.error('Error storing in MongoDB:', err);
  }
}

async function main(game) {
  let finished = false;

  if (config.maxmind.update) await updateMaxmind();

  const cityLookup = await maxmind.open('./GeoLite2-City.mmdb');
  const asnLookup = await maxmind.open('./GeoLite2-ASN.mmdb');

  let scanAuth = config.java.auth && Date.now() / 1000 >= lastAuth + config.java.authScanDelay;
  if (scanAuth) {
    console.log(`[${game}] Auth scan`);
    lastAuth = Math.round(Date.now() / 1000);

    let buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(lastAuth));
    fs.writeFileSync('./lastAuth', buf);
  }

  let serverList;

  if (game == 'java') {
    if (config.java.customIps) serverList = fs.readFileSync(config.java.ipsPath);
    else {
      while (serverList == null) {
        try {
          serverList = Buffer.from(await (await fetch('https://github.com/kgurchiek/Minecraft-Server-Scanner/raw/main/ips')).arrayBuffer());
        } catch (err) {
          console.error('Error fetching server list:', err);
          await new Promise(res => setTimeout(res, 1000));
        }
      }
    }
  } else {
    if (config.bedrock.customIps) serverList = fs.readFileSync(config.bedrock.ipsPath);
    else {
      let tries = 0;
      while (serverList == null) {
        tries++;
        try {
          serverList = Buffer.from(await (await fetch('https://github.com/kgurchiek/Minecraft-Server-Scanner/raw/main/ips_b')).arrayBuffer());
        } catch (err) {
          console.error('Error fetching server list:', err);
          if (tries == 3) process.exit();
          await new Promise(res => setTimeout(res, 1000));
        }
      }
    }
  }

  let totalServers = Math.floor(serverList.length / 6);
  console.log(`[${game}] Total servers: ${totalServers.toLocaleString()}`);

  let serversPinged = 0;
  let resultCount = 0;
  let mongoStoredCount = 0;

  let serverQueue = [];
  let playerQueue = [];
  let historyQueue = [];
  let bedrockQueue = [];

  async function writeServers(servers, auth) {
    let size = servers.length;
    let placeholder = 1;
    let rows = new Array(servers.length).fill(null).map(a => `(${new Array(servers[0].length).fill(null).map(a => `$${placeholder++}`).concat([`to_tsvector('simple', $${placeholder - (auth ? 14 : 13)})`]).join(', ')})`).join(',');
    let params = servers.reduce((a, b) => a.concat(b), []);

    if (config.writeLogs) console.log(`[${game}] Writing ${size} servers...`);
    servers.length = 0;

    try {
      await pool.query(`INSERT INTO servers (ip, port, discovered, lastSeen, version, protocol, description, rawDescription, playerCount, playerLimit, hasFavicon, hasForgeData, enforcesSecureChat, org, country, city, lat, lon${auth ? ', cracked' : ''}, hasPlayerSample, descriptionVector) VALUES ${rows} ON CONFLICT (ip, port) DO UPDATE SET lastSeen = excluded.lastSeen, version = excluded.version, protocol = excluded.protocol, description = excluded.description, rawDescription = excluded.rawDescription, playerCount = excluded.playerCount, playerLimit = excluded.playerLimit, hasFavicon = excluded.hasFavicon, hasForgeData = excluded.hasForgeData, enforcesSecureChat = excluded.enforcesSecureChat, org = excluded.org, country = excluded.country, city = excluded.city, lat = excluded.lat, lon = excluded.lon, ${auth ? 'cracked = excluded.cracked,' : ''} hasPlayerSample = (servers.hasPlayerSample OR excluded.hasPlayerSample), descriptionVector = excluded.descriptionVector;`, params)
    } catch (err) {
      console.error('Error writing servers to db:', {
        rows: rows.length,
        params: params.length
      }, err)
    }

    if (config.writeLogs) console.log(`[${game}] Finished writing ${size} servers.`);
  }

  async function handleServersQueue() {
    if (serverQueue.length > 0 && (finished || serverQueue.length >= config.postgres.batch.java.servers.min)) await writeServers(serverQueue.splice(0, config.postgres.batch.java.servers.max), scanAuth);
    setTimeout(handleServersQueue);
  }
  handleServersQueue();

  async function writePlayers(players, history) {
    let size = players.length;

    if (config.writeLogs) console.log(`[${game}] Writing ${size} players...`);

    if (players.length > 0) {
      let placeholder = 1;
      let rows = new Array(players.length).fill(null).map(a => `(${new Array(players[0].length).fill(null).map(a => `$${placeholder++}`).join(', ')})`).join(',');
      let params = players.reduce((a, b) => a.concat(b), []);
      players.length = 0;

      try {
        await pool.query(`INSERT INTO players (name, id) VALUES ${rows} ON CONFLICT (name, id) DO NOTHING;`, params)
      } catch (err) {
        console.error('Error writing players to db:', {
          rows: rows.length,
          params: params.length
        }, err);
      }
    }

    if (config.writeLogs) console.log(`[${game}] Finished writing ${size} players.`);

    if (history.length > 0) await writeHistory(history);
  }

  async function writeHistory(history) {
    let size = history.length;

    if (config.writeLogs) console.log(`[${game}] Writing history for ${size} players...`);

    let placeholder = 1;
    history = history.reduce((a, b) => a.concat(a.find(c => compareArray(b.slice(0, 4), c.slice(0, 4))) ? [] : [b]), []);
    let rows = new Array(history.length).fill(null).map(a => `((SELECT serverId FROM servers WHERE ip = $${placeholder++} AND port = $${placeholder++}), (SELECT playerId FROM players WHERE name = $${placeholder++} AND id = $${placeholder++}), $${placeholder++})`).join(',');
    let params = history.reduce((a, b) => a.concat(b), []);
    history.length = 0;

    try {
      await pool.query(`INSERT INTO history (serverId, playerId, lastSession) VALUES ${rows} ON CONFLICT (serverId, playerId) DO UPDATE SET lastSession = excluded.lastSession;`, params)
    } catch (err) {
      console.error('Error writing history to db:', {
        rows: rows.length,
        params: params.length
      }, err)
    }

    if (config.writeLogs) console.log(`[${game}] Finished writing history for ${size} players.`);
  }

  async function handlePlayersQueue() {
    if (playerQueue.length > 0 && (finished || playerQueue.length >= config.postgres.batch.java.players.min)) await writePlayers(playerQueue.splice(0, config.postgres.batch.java.players.max), historyQueue.splice(0, config.postgres.batch.java.players.max));
    setTimeout(handlePlayersQueue);
  }
  handlePlayersQueue();

  async function writeBedrock(servers) {
    let size = servers.length;

    if (config.writeLogs) console.log(`[${game}] Writing ${size} servers...`);

    let placeholder = 1;
    let rows = new Array(servers.length).fill(null).map(a => `(${new Array(servers[0].length).fill(null).map(a => `$${placeholder++}`).join(', ')})`).join(',');
    let params = servers.reduce((a, b) => a.concat(b), []);
    servers.length = 0;

    try {
      await pool.query(`INSERT INTO bedrock (ip, port, discovered, lastSeen, education, version, protocol, description, rawDescription, description2, rawDescription2, playerCount, playerLimit, gameMode, modeId, org, country, city, lat, lon) VALUES ${rows} ON CONFLICT (ip, port) DO UPDATE SET lastSeen = excluded.lastSeen, education = excluded.education, version = excluded.version, protocol = excluded.protocol, description = excluded.description, rawDescription = excluded.rawDescription, description2 = excluded.description2, rawDescription2 = excluded.rawDescription2, playerCount = excluded.playerCount, playerLimit = excluded.playerLimit, gameMode = excluded.gameMode, modeId = excluded.modeId, org = excluded.org, country = excluded.country, city = excluded.city, lat = excluded.lat, lon = excluded.lon;`, params)
    } catch (err) {
      console.error('Error writing servers to db:', err)
    }

    if (config.writeLogs) console.log(`[${game}] Finished writing ${size} servers.`);
  }

  async function handleBedrockQueue() {
    if (bedrockQueue.length > 0 && (finished || bedrockQueue.length >= config.postgres.batch.bedrock.servers.min)) await writeBedrock(bedrockQueue.splice(0, config.postgres.batch.bedrock.servers.max));
    setTimeout(handleBedrockQueue);
  }
  handleBedrockQueue();

  let writeStream = config[game].saveToFile ? fs.createWriteStream(`results${game == 'java' ? '' : '_b'}${config[game].compressed ? '' : '.json'}`) : null;
  if (config[game].saveToFile && !config[game].compressed) writeStream.write('[');

  function getServer(i) {
    const ip = `${serverList[i * 6]}.${serverList[(i * 6) + 1]}.${serverList[(i * 6) + 2]}.${serverList[(i * 6) + 3]}`;
    const port = serverList[(i * 6) + 4] * 256 + serverList[(i * 6) + 5];
    return {
      ip,
      port
    };
  }

  async function pingServer(server) {
    serversPinged++;

    try {
      let result = {};
      let response = await (game == 'java' ? ping : bedrockPing)(server.ip, server.port, 774, config[game].timeout);
      let lastSeen = Math.floor(Date.now() / 1000);

      if (response == null || typeof response != 'object') return;

      resultCount++;

      if (config[game].ping) {
        if (config[game].postgres || (config[game].saveToFile && !config[game].compressed)) {
          if (game == 'java') {
            result = {
              ip: server.ip,
              port: server.port,
              version: response.version,
              players: response.players,
              description: response.description,
              enforcesSecureChat: response.enforcesSecureChat,
              hasFavicon: response.favicon != null,
              hasForgeData: response.forgeData != null,
              lastSeen: lastSeen
            }
          } else result = response;

          let location = cityLookup.get(server.ip);
          if (location != null) {
            result['geo'] = {};
            if (location.country != null) {
              result['geo']['country'] = location.country.iso_code;
            } else {
              result['geo']['country'] = location.registered_country.iso_code;
            }

            if (location.city != null) {
              result['geo']['city'] = location.city.names.en;
              result['geo']['lat'] = location.location.latitude;
              result['geo']['lon'] = location.location.longitude;
            }
          }

          let org = asnLookup.get(server.ip);
          if (org != null) result['org'] = org.autonomous_system_organization;
        }
      }

      if (game == 'java' && scanAuth && (config[game].postgres || (config[game].saveToFile && !config[game].compressed))) {
        const auth = await authCheck(server.ip, server.port, (response.version?.protocol == null || minecraftData(response.version.protocol) == null) ? 763 : response.version.protocol, config[game].timeout);
        if (typeof auth != 'string') result.cracked = auth;
      }

      // Store in MongoDB - this is the new part!
      if (game == 'java') {
        const mongoData = {
          ip: server.ip,
          port: server.port,
          lastSeen: lastSeen,
          version: result.version?.name,
          protocol: result.version?.protocol,
          description: cleanDescription(result.description),
          rawDescription: JSON.stringify(result.description),
          playerCount: result.players?.online,
          playerLimit: result.players?.max,
          players: result.players,
          hasFavicon: result.hasFavicon,
          hasForgeData: result.hasForgeData,
          enforcesSecureChat: result.enforcesSecureChat,
          cracked: result.cracked,
          geo: result.geo,
          org: result.org
        };
        await storeInMongoDB(mongoData, game);
        mongoStoredCount++;
      } else {
        const mongoData = {
          ip: server.ip,
          port: server.port,
          lastSeen: lastSeen,
          education: result.edition == 'MCEE',
          version: result.version?.name,
          protocol: parseInt(result.version?.protocol),
          description: cleanDescription(result.description),
          rawDescription: result.description,
          description2: cleanDescription(result.description2),
          rawDescription2: result.description2,
          playerCount: parseInt(result.players?.online),
          playerLimit: parseInt(result.players?.max),
          gameMode: result.gamemode?.name,
          modeId: parseInt(result.gamemode?.id),
          geo: result.geo,
          org: result.org
        };
        await storeInMongoDB(mongoData, game);
        mongoStoredCount++;
      }

      if (config[game].postgres) {
        let newIp = server.ip.split('.').reverse().map((a, i) => parseInt(a) * 256 ** i).reduce((a, b) => a + b, 0) - 2147483648;
        let newPort = server.port - 32768;

        if (game == 'java' && config[game].ping) {
          if (response.players?.sample != null && Array.isArray(response.players.sample)) {
            for (const player of response.players.sample) {
              if (player.name == null || player.id == null || typeof player.name != 'string' || typeof player.id != 'string') continue;
              playerQueue.push([player.name, player.id]);
              historyQueue.push([newIp, newPort, player.name, player.id, result.lastSeen]);
            }
          }
        }

        if (game == 'java') {
          serverQueue.push([
            newIp,
            newPort,
            lastSeen,
            lastSeen,
            result.version?.name,
            result.version?.protocol,
            cleanDescription(result.description),
            JSON.stringify(result.description),
            result.players?.online,
            result.players?.max,
            result.hasFavicon,
            result.hasForgeData,
            result.enforcesSecureChat,
            result.org,
            result.geo?.country,
            result.geo?.city,
            result.geo?.lat,
            result.geo?.lon
          ].concat(
            scanAuth ? [result.cracked] : [], [result.players?.sample != null]
          ));
        } else {
          bedrockQueue.push([
            newIp,
            newPort,
            lastSeen,
            lastSeen,
            result.edition == 'MCEE',
            result.version.name,
            parseInt(result.version.protocol),
            cleanDescription(result.description),
            result.description,
            cleanDescription(result.description2),
            result.description2,
            parseInt(result.players.online),
            parseInt(result.players.max),
            result.gamemode.name,
            parseInt(result.gamemode.id),
            result.org,
            result.geo?.country,
            result.geo?.city,
            Number(result.geo?.lat),
            Number(result.geo?.lon)
          ].map(a => (typeof a == 'number' && isNaN(a)) ? null : a));
        }
      }

      if (config[game].saveToFile) {
        result.players = response.players;
        if (config[game].compressed) {
          const splitIP = server.ip.split('.');
          writeStream.write(Buffer.from([
            parseInt(splitIP[0]),
            parseInt(splitIP[1]),
            parseInt(splitIP[2]),
            parseInt(splitIP[3]),
            Math.floor(server.port / 256),
            server.port % 256
          ]));
        } else {
          writeStream.write(`${resultCount > 1 ? ',' : ''}\n${JSON.stringify(result)}`);
        }
      }

    } catch (error) {
      console.log(error);
    }
  }

  console.log(`[${game}] Starting search...`);

  let startTime = Date.now();
  const progressLog = setInterval(() => {
    const averageRate = Math.floor((Date.now() - startTime) / 1000) / serversPinged;
    let estimatedTime = Math.floor(totalServers - serversPinged) * averageRate;

    const hours = Math.floor(estimatedTime / 3600);
    estimatedTime %= 3600;
    const minutes = Math.floor(estimatedTime / 60);
    estimatedTime %= 60
    const seconds = Math.floor(estimatedTime);

    let queueLogs = [...(game == 'java' ? [
        [serverQueue.length, 'Servers'],
        [playerQueue.length, 'Players'],
        [historyQueue.length, 'Player History']
      ] : []),
      ...(game == 'bedrock' ? [
        [bedrockQueue.length, 'Servers']
      ] : [])
    ];

    console.log(`[${game}] ${serversPinged}/${totalServers} (${Math.floor(serversPinged / totalServers * 100)}%) Results: ${resultCount} MongoDB: ${mongoStoredCount} Estimated ${hours > 0 ? `${hours}:${minutes < 10 ? 0 : ''}${minutes}` : minutes}:${seconds < 10 ? 0 : ''}${seconds} remaining.${config[game].postgres ? ` Queues: ${queueLogs.map(a => `${a[1]}: ${a[0]}`).join(', ')}` : ''}`);
  }, 3000);

  serversPinged = 0;

  var startNum = Math.floor(Math.random() * totalServers) * 6;
  serverList = Buffer.concat([serverList.slice(startNum), serverList.slice(0, startNum)]);

  for (let j = 0; j < totalServers; j++) {
    await new Promise(res => {
      let interval = setInterval(() => {
        if (
          serverQueue.length < config.postgres.batch.java.servers.max &&
          playerQueue.length < config.postgres.batch.java.players.max &&
          historyQueue.length < config.postgres.batch.java.players.max &&
          bedrockQueue.length < config.postgres.batch.bedrock.servers.max
        ) {
          clearInterval(interval);
          res();
        }
      });
    });

    pingServer(getServer(j));
    await new Promise(res => setTimeout(res, (1 / config[game].rate) * 1000));
  }

  await new Promise(res => setTimeout(res, config[game].timeout));

  clearInterval(progressLog);
  finished = true;

  console.log(`[${game}] Finished scanning ${resultCount} servers in ${((Date.now() - startTime) / 1000).toFixed(1)} seconds.`);
  console.log(`[${game}] Stored ${mongoStoredCount} servers in MongoDB.`);

  await new Promise(res => {
    let interval = setInterval(() => {
      let queueLogs = [
        [serverQueue.length, 'Servers'],
        [playerQueue.length, 'Players'],
        [historyQueue.length, 'Player History'],
        [bedrockQueue.length, 'Servers']
      ].filter(a => a[0] > 0);
      if (queueLogs.length == 0) {
        clearInterval(interval);
        res();
      } else console.log(`Waiting for database queries to complete: ${queueLogs.map(a => `${a[1]}: ${a[0]}`).join(' ')}`);
    }, 100)
  });

  if (config[game].saveToFile) {
    if (!config[game].compressed) writeStream.write('\n]');
    writeStream.close();
    console.log(`[${game}] Saved results to ${writeStream.path}`);
  }
}

(async () => {
  // Connect to MongoDB first
  await connectMongoDB();

  if (pool) {
    pool.on('connect', client => {
      client.query(`SET statement_timeout = ${config.postgres.timeout}`).catch(err => {
        console.error('Failed to set statement_timeout for upsert pool:', err);
      });
    });

    try {
      await pool.query('SELECT 1');
      console.log('Connected to database');
    } catch (err) {
      console.error('Error connecting to database:', err);
      process.exit(1);
    }
  }

  if (config.java.scan) await main('java');
  if (config.bedrock.scan) await main('bedrock');

  // Close MongoDB connection
  if (mongoClient) {
    await mongoClient.close();
    console.log('MongoDB connection closed');
  }

  process.exit();
})();