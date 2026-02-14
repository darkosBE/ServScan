const { spawn } = require('child_process');
const database = require('./database.js');
const { queryJava, queryBedrock } = require('./minecraftCheck.js');

module.exports = async (command, prefix, edition = 'java') => {
    const dupeCheck = new Set();
    const verifiedServers = [];
    let totalFound = 0;
    let verified = 0;
    let checking = 0;
    
    return new Promise(async (res) => {
        const childProcess = spawn('sh', ['-c', command]);
        let finished = false;

        let leftOver = '';
        
        // Process each found IP immediately
        async function processServer(ip, portNum) {
            const key = `${ip}:${portNum}`;
            
            if (dupeCheck.has(key)) return;
            dupeCheck.add(key);
            totalFound++;
            checking++;
            
            console.log(prefix, `Found open port: ${ip}:${portNum} - Checking if Minecraft...`);
            
            try {
                const query = edition === 'java' ? queryJava : queryBedrock;
                const info = await query(ip, portNum, 5000);
                
                if (info && info.online && info.version) {
                    // Valid Minecraft server!
                    verified++;
                    verifiedServers.push({ ip, port: portNum, edition });
                    
                    const isNew = await database.saveServer(ip, portNum, edition, info);
                    if (isNew) {
                        console.log(prefix, `✅ NEW MINECRAFT SERVER: ${ip}:${portNum} - ${info.version} - ${info.motd.substring(0, 50)}${info.motd.length > 50 ? '...' : ''} (${info.players.online}/${info.players.max})`);
                    } else {
                        console.log(prefix, `🔄 Updated: ${ip}:${portNum}`);
                    }
                    
                    // Save players if available
                    if (info.samplePlayers && info.samplePlayers.length > 0) {
                        for (const player of info.samplePlayers) {
                            try {
                                await database.savePlayer({
                                    username: player.username,
                                    uuid: player.uuid,
                                    serverIp: ip,
                                    serverPort: portNum
                                });
                            } catch (e) {}
                        }
                        console.log(prefix, `👤 Tracked ${info.samplePlayers.length} players`);
                    }
                } else {
                    console.log(prefix, `❌ Not Minecraft: ${ip}:${portNum}`);
                }
            } catch (err) {
                console.log(prefix, `❌ Error: ${ip}:${portNum} - ${err.message}`);
            }
            
            checking--;
            
            // Check if we're done
            if (finished && checking === 0) {
                console.log(prefix, `Scan complete! Found ${totalFound} open ports, verified ${verified} Minecraft servers`);
                dupeCheck.clear();
                res(verifiedServers);
            }
        }
        
        childProcess.stdout.on('data', async (data) => {
            let string = data.toString();
            string = leftOver + string;
            leftOver = '';
            const items = string.split(',\n');
            
            for (let i = 0; i < items.length; i++) {
                let line = items[i];
                if (line.startsWith('[\n')) line = line.substring(2);
                if (line.endsWith('\n]\n')) line = line.substring(0, line.length - 3);
                line = line.trim();
                
                try {
                    const obj = JSON.parse(line);
                    for (const port of obj.ports) {
                        const splitIP = obj.ip.split('.');
                        const ip = `${splitIP[0]}.${splitIP[1]}.${splitIP[2]}.${splitIP[3]}`;
                        const portNum = port.port;
                        
                        // Process immediately (don't await, let it run in parallel)
                        processServer(ip, portNum);
                    }
                } catch (err) {
                    leftOver = items[items.length - 1];
                }
            }
        });

        childProcess.stderr.on('data', (data) => {
            const msg = data.toString();
            if (!msg.includes('rate:')) {
                console.log(prefix, msg);
            }
        });

        childProcess.on('close', async (code) => {
            finished = true;
            
            if (checking === 0) {
                console.log(prefix, `Scan complete! Found ${totalFound} open ports, verified ${verified} Minecraft servers`);
                dupeCheck.clear();
                res(verifiedServers);
            } else {
                console.log(prefix, `Masscan finished, waiting for ${checking} verifications to complete...`);
                // Wait for remaining checks
                const waitInterval = setInterval(() => {
                    if (checking === 0) {
                        clearInterval(waitInterval);
                        console.log(prefix, `All done! Found ${totalFound} open ports, verified ${verified} Minecraft servers`);
                        dupeCheck.clear();
                        res(verifiedServers);
                    }
                }, 1000);
            }
        });
    })
}