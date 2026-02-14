const mineflayer = require('mineflayer');
const fs = require('fs');

async function checkAndWarnServer(ip, port, info) {
    // Check if server is cracked/offline mode
    // Servers with online-mode=false allow any username
    
    try {
        // Determine version to use
        let version = false; // false = auto-detect
        
        // If server reports weird version like 1.21.11, force a supported version
        if (info && info.version) {
            const versionStr = info.version;
            // Check for weird versions (like 1.21.11 which doesn't exist)
            const weirdVersionMatch = versionStr.match(/1\.(\d+)\.(\d+)/);
            if (weirdVersionMatch) {
                const major = parseInt(weirdVersionMatch[1]);
                const patch = parseInt(weirdVersionMatch[2]);
                // If patch version is > 4, it's likely fake/modded
                if (major === 21 && patch > 4) {
                    console.log(`[WARNER] Server ${ip}:${port} reports fake version ${versionStr}, using 1.21.1`);
                    version = '1.21.1';
                } else if (major === 20 && patch > 4) {
                    version = '1.20.4';
                } else if (major === 19 && patch > 4) {
                    version = '1.19.4';
                } else if (major === 18 && patch > 2) {
                    version = '1.18.2';
                } else if (major === 17 && patch > 1) {
                    version = '1.17.1';
                } else if (major === 16 && patch > 5) {
                    version = '1.16.5';
                }
            }
        }
        
        // Create bot options
        let botOptions = {
            host: ip,
            port: port,
            username: 'Syzdark_Found_YOU',
            auth: 'offline', // Try to join without authentication
            connectTimeout: 10000,
            checkTimeoutInterval: 30000
        };
        
        // If we determined a specific version, use it
        if (version) {
            botOptions.version = version;
        }
        
        const bot = mineflayer.createBot(botOptions);

        return new Promise((resolve) => {
            let joined = false;
            let ended = false;
            
            bot.on('login', () => {
                if (ended) return;
                joined = true;
                console.log(`[WARNER] ⚠️ Joined UNPROTECTED server: ${ip}:${port}`);
                
                // Save to cracked_ips.txt
                try {
                    fs.appendFileSync('cracked_ips.txt', `${ip}:${port}\n`);
                    console.log(`[WARNER] 💾 Saved to cracked_ips.txt: ${ip}:${port}`);
                } catch (e) {
                    console.log(`[WARNER] ❌ Could not save to cracked_ips.txt: ${e.message}`);
                }
                
                // Send warning message
                setTimeout(() => {
                    if (ended) return;
                    try {
                        bot.chat('Your Server has been found by syzdark. It is now saved on our database.');
                    } catch (e) {}
                    
                    // Disconnect after sending message
                    setTimeout(() => {
                        if (!ended) {
                            ended = true;
                            try {
                                bot.end(); // Use end() instead of quit()
                            } catch (e) {}
                            resolve(true);
                        }
                    }, 2000);
                }, 1000);
            });

            bot.on('error', (err) => {
                if (!joined && !ended) {
                    // Check if it's a version error
                    if (err.message && err.message.includes('version')) {
                        console.log(`[WARNER] Version mismatch for ${ip}:${port} - ${err.message}`);
                    }
                    // Server is protected (online-mode=true) or other error
                    ended = true;
                    try {
                        bot.end();
                    } catch (e) {}
                    resolve(false);
                }
            });

            bot.on('end', () => {
                if (!ended) {
                    ended = true;
                    resolve(joined);
                }
            });

            bot.on('kicked', (reason) => {
                if (!ended) {
                    ended = true;
                    try {
                        bot.end();
                    } catch (e) {}
                    // If kicked with specific message, might be whitelist or other
                    resolve(false);
                }
            });

            // Timeout after 15 seconds
            setTimeout(() => {
                if (!joined && !ended) {
                    ended = true;
                    try {
                        bot.end();
                    } catch (e) {}
                    resolve(false);
                }
            }, 15000);
        });
    } catch (error) {
        console.log(`[WARNER] Error checking ${ip}:${port}:`, error.message);
        return false;
    }
}

module.exports = { checkAndWarnServer };