const net = require('net');
const dgram = require('dgram');
const varint = require('varint');
const { rescans, rescanRate, rescanTimeout } = require('./config.json');
const database = require('./database.js');

function queryJava(ip, port, timeout) {
  return new Promise((resolve, reject) => {
    const client = new net.Socket();
    let responseData = Buffer.alloc(0);
    let resolved = false;

    const timeoutCheck = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        client.destroy();
        resolve(null);
      }
    }, timeout);

    client.connect(port, ip, () => {
      // Send handshake packet (protocol version 760 = 1.19.2)
      const host = Buffer.from(ip);
      const handshakePacket = Buffer.concat([
        Buffer.from([0x00]), // packet id
        Buffer.from(varint.encode(760)), // protocol version
        Buffer.from([host.length]),
        host,
        Buffer.from([(port >> 8) & 0xFF, port & 0xFF]),
        Buffer.from([0x01]) // next state (1 for status)
      ]);
      
      const packetLength = Buffer.alloc(1);
      packetLength.writeUInt8(handshakePacket.length);
      client.write(Buffer.concat([packetLength, handshakePacket]));
      
      // Send status request
      client.write(Buffer.from([0x01, 0x00]));
    });

    client.on('data', (data) => {
      if (resolved) return;
      responseData = Buffer.concat([responseData, data]);
      
      try {
        // Parse packet
        let offset = 0;
        const length = varint.decode(responseData, offset);
        offset += varint.decode.bytes;
        
        if (responseData.length < offset + length) return;
        
        const packetId = responseData[offset];
        offset += 1;
        
        if (packetId !== 0) {
          if (!resolved) {
            resolved = true;
            client.destroy();
            clearTimeout(timeoutCheck);
            resolve(null);
          }
          return;
        }
        
        const jsonLength = varint.decode(responseData, offset);
        offset += varint.decode.bytes;
        
        if (responseData.length < offset + jsonLength) return;
        
        const jsonString = responseData.slice(offset, offset + jsonLength).toString('utf8');
        
        // STRICT validation - must be valid JSON with Minecraft-specific fields
        let status;
        try {
          status = JSON.parse(jsonString);
        } catch (e) {
          if (!resolved) {
            resolved = true;
            client.destroy();
            clearTimeout(timeoutCheck);
            resolve(null);
          }
          return;
        }
        
        // Must have version field to be a valid Minecraft server
        if (!status.version || !status.version.name) {
          if (!resolved) {
            resolved = true;
            client.destroy();
            clearTimeout(timeoutCheck);
            resolve(null);
          }
          return;
        }
        
        // Valid Minecraft server!
        if (!resolved) {
          resolved = true;
          client.destroy();
          clearTimeout(timeoutCheck);
          
          // Extract MOTD
          let motd = '';
          if (typeof status.description === 'string') {
            motd = status.description;
          } else if (status.description && status.description.text) {
            motd = status.description.text;
          } else if (status.description && Array.isArray(status.description.extra)) {
            motd = status.description.extra.map(e => e.text || '').join('');
          }
          
          // Extract player sample if available
          let samplePlayers = null;
          if (status.players && status.players.sample && Array.isArray(status.players.sample)) {
            samplePlayers = status.players.sample.map(p => ({
              username: p.name,
              uuid: p.id
            }));
          }
          
          resolve({
            online: true,
            version: status.version.name,
            protocol: status.version.protocol || 0,
            motd: motd.replace(/§[0-9a-fk-or]/gi, '').substring(0, 500),
            players: {
              online: status.players?.online || 0,
              max: status.players?.max || 0
            },
            favicon: status.favicon ? true : false,
            samplePlayers: samplePlayers
          });
        }
      } catch (e) {
        // Continue waiting for more data
      }
    });

    client.on('error', () => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeoutCheck);
        resolve(null);
      }
    });

    client.on('close', () => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeoutCheck);
        resolve(null);
      }
    });
  });
}

function queryBedrock(ip, port, timeout) {
  return new Promise((resolve, reject) => {
    let resolved = false;
    
    const timeoutCheck = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        try { client.close(); } catch(e) {}
        resolve(null);
      }
    }, timeout);
    
    const magic = Buffer.from('00ffff00fefefefefdfdfdfd12345678', 'hex');
    const timeBuffer = Buffer.allocUnsafe(8);
    timeBuffer.writeBigInt64BE(BigInt(Date.now()), 0);
    const clientGUID = Buffer.allocUnsafe(8);
    for (let i = 0; i < 8; i++) clientGUID.writeUInt8(Math.floor(Math.random() * 256), i);
    const packet = Buffer.concat([Buffer.from([0x01]), timeBuffer, magic, clientGUID]);
    
    const client = dgram.createSocket('udp4');
    
    client.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeoutCheck);
        resolve(null);
      }
    });
    
    client.send(packet, port, ip, (err) => {
      if (err && !resolved) {
        resolved = true;
        clearTimeout(timeoutCheck);
        resolve(null);
      }
    });
    
    client.on('message', (message, remote) => {
      if (resolved) return;
      
      try {
        // Bedrock response must start with 0x1c (Unconnected Pong)
        if (message[0] !== 0x1c || message.length < 35) {
          if (!resolved) {
            resolved = true;
            client.close();
            clearTimeout(timeoutCheck);
            resolve(null);
          }
          return;
        }
        
        message = message.slice(33);
        let len = message.slice(0, 2).readUInt16BE();
        if (message.length < len + 2) {
          if (!resolved) {
            resolved = true;
            client.close();
            clearTimeout(timeoutCheck);
            resolve(null);
          }
          return;
        }
        
        const data = message.slice(2, len + 2).toString().split(';');
        
        // STRICT: Must be MCPE or MCEE edition
        const edition = data[0];
        if (!['MCPE', 'MCEE'].includes(edition)) {
          if (!resolved) {
            resolved = true;
            client.close();
            clearTimeout(timeoutCheck);
            resolve(null);
          }
          return;
        }
        
        // Valid Bedrock server!
        if (!resolved) {
          resolved = true;
          client.close();
          clearTimeout(timeoutCheck);
          
          resolve({
            online: true,
            edition: edition,
            motd: (data[1] || '').replace(/§[0-9a-fk-or]/gi, ''),
            version: data[3] || 'Unknown',
            protocol: parseInt(data[2]) || 0,
            players: {
              online: parseInt(data[4]) || 0,
              max: parseInt(data[5]) || 0
            },
            gameMode: data[8] || 'Unknown'
          });
        }
      } catch (err) {
        if (!resolved) {
          resolved = true;
          client.close();
          clearTimeout(timeoutCheck);
          resolve(null);
        }
      }
    });
  });
}

module.exports = async (servers, prefix = '', game = 'java') => {
  return new Promise(async (resolve, reject) => {
    const dupeCheck = new Set();
    let serversPinged = 0;
    let totalResults = 0;
    let startTime;
    const totalServers = servers.length;

    async function pingServer(serverIndex) {
      serversPinged++;
      if (dupeCheck.has(serverIndex)) return;
      const server = servers[serverIndex];
      
      try {
        const query = game === 'java' ? queryJava : queryBedrock;
        const info = await query(server.ip, server.port, rescanTimeout);
        
        // STRICT: Only save if we got valid Minecraft server info
        if (info && info.online && info.version) {
          totalResults++;
          dupeCheck.add(serverIndex);
          
          const isNew = await database.saveServer(server.ip, server.port, game, info);
          if (isNew) {
            console.log(prefix, `✓ NEW MINECRAFT SERVER: ${server.ip}:${server.port} - ${info.motd.substring(0, 50)}${info.motd.length > 50 ? '...' : ''}`);
          } else {
            console.log(prefix, `↻ Updated: ${server.ip}:${server.port}`);
          }
          
          // Save player information if available
          if (info.samplePlayers && info.samplePlayers.length > 0) {
            for (const player of info.samplePlayers) {
              try {
                await database.savePlayer({
                  username: player.username,
                  uuid: player.uuid,
                  serverIp: server.ip,
                  serverPort: server.port
                });
              } catch (e) {
                // Player might already exist
              }
            }
            console.log(prefix, `👤 Tracked ${info.samplePlayers.length} players on ${server.ip}:${server.port}`);
          }
        } else {
          console.log(prefix, `✗ Not a Minecraft server: ${server.ip}:${server.port}`);
        }
      } catch (error) {
        console.log(prefix, `✗ Error checking ${server.ip}:${server.port}: ${error.message}`);
      }
    }

    for (var i = 0; i < rescans; i++) {
      const progressLog = setInterval(() => {
        if (serversPinged === 0) return;
        const elapsed = Math.floor((new Date().getTime() - startTime) / 1000);
        const averageRate = elapsed / serversPinged;
        let estimatedTime = Math.floor(totalServers - serversPinged) * averageRate;
        const hours = Math.floor(estimatedTime / 3600);
        estimatedTime %= 3600;
        const minutes = Math.floor(estimatedTime / 60);
        estimatedTime %= 60;
        const seconds = Math.floor(estimatedTime);
        console.log(prefix, `${serversPinged}/${totalServers} (${Math.floor(serversPinged / totalServers * 100)}%)  Verified: ${totalResults}  Est. ${hours > 0 ? `${hours}:${minutes < 10 ? 0 : ''}${minutes}` : minutes}:${seconds < 10 ? 0 : ''}${seconds} remaining.`);
      }, 3000);

      serversPinged = 0;

      // Shuffle servers
      for (let i = servers.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [servers[i], servers[j]] = [servers[j], servers[i]];
      }
      
      startTime = new Date().getTime();
      
      for (let j = 0; j < totalServers; j++) {
        pingServer(j);
        await new Promise(res => setTimeout(res, (1 / rescanRate) * 1000));
      }
      
      await new Promise(res => setTimeout(res, rescanTimeout));
      clearInterval(progressLog);
      console.log(prefix, `Finished scan ${i + 1}/${rescans}: ${totalResults} verified Minecraft servers in ${(new Date() - startTime) / 1000}s at ${new Date().toLocaleString()}.`);
    }
    
    resolve(totalResults);
  });
}

// Export query functions for rescan.js
module.exports.queryJava = queryJava;
module.exports.queryBedrock = queryBedrock;