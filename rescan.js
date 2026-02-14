const database = require('./database.js');
const { queryJava, queryBedrock } = require('./minecraftCheck.js');
const config = require('./config.json');

// Rescan interval in milliseconds (1 hour = 3600000 ms)
const RESCAN_INTERVAL = 60 * 60 * 1000;

// Concurrent scanning settings
const CONCURRENT_SCANS = 20; // Scan 20 servers at once
const SCAN_DELAY = 10; // 10ms delay between batches (was 100ms)

async function rescanServer(server) {
    try {
        const query = server.edition === 'java' ? queryJava : queryBedrock;
        const info = await query(server.ip, server.port, config.rescanTimeout);
        
        if (info && info.online) {
            // Server is still online - update info
            await database.saveServer(server.ip, server.port, server.edition, info);
            console.log(`[RESCAN] ✓ Online: ${server.ip}:${server.port} - ${info.motd.substring(0, 40)}${info.motd.length > 40 ? '...' : ''} (${info.players.online}/${info.players.max})`);
            
            // Track players during rescan too!
            if (info.samplePlayers && info.samplePlayers.length > 0) {
                let newPlayers = 0;
                for (const player of info.samplePlayers) {
                    try {
                        const isNew = await database.savePlayer({
                            username: player.username,
                            uuid: player.uuid,
                            serverIp: server.ip,
                            serverPort: server.port
                        });
                        if (isNew) newPlayers++;
                    } catch (e) {
                        // Player might already exist
                    }
                }
                if (newPlayers > 0) {
                    console.log(`[RESCAN] 👤 Found ${newPlayers} new players on ${server.ip}:${server.port}`);
                }
            }
            
            return true;
        } else {
            // Server is offline
            await database.markOffline(server.ip, server.port);
            console.log(`[RESCAN] ✗ Offline: ${server.ip}:${server.port}`);
            return false;
        }
    } catch (error) {
        console.log(`[RESCAN] Error checking ${server.ip}:${server.port}:`, error.message);
        return false;
    }
}

async function rescanAll() {
    console.log('\n=== Starting Rescan ===');
    console.log(new Date().toISOString());
    
    let checked = 0;
    let online = 0;
    let offline = 0;
    
    // Get all servers from database
    const javaServers = await database.getAllServers('java');
    const bedrockServers = await database.getAllServers('bedrock');
    const allServers = [...javaServers, ...bedrockServers];
    
    console.log(`Found ${allServers.length} servers to rescan (${javaServers.length} Java, ${bedrockServers.length} Bedrock)`);
    console.log(`Scanning ${CONCURRENT_SCANS} servers concurrently for maximum speed...`);
    
    // Process servers in concurrent batches
    for (let i = 0; i < allServers.length; i += CONCURRENT_SCANS) {
        const batch = allServers.slice(i, i + CONCURRENT_SCANS);
        
        // Scan batch concurrently
        const results = await Promise.all(
            batch.map(async (server) => {
                const isOnline = await rescanServer(server);
                return isOnline;
            })
        );
        
        // Update counters
        checked += batch.length;
        results.forEach(isOnline => {
            if (isOnline) online++;
            else offline++;
        });
        
        // Show progress every 50 servers
        if (checked % 50 === 0 || checked === allServers.length) {
            console.log(`[RESCAN] Progress: ${checked}/${allServers.length} (${Math.floor(checked/allServers.length*100)}%) - Online: ${online}, Offline: ${offline}`);
        }
        
        // Small delay between batches (much faster than 100ms per server)
        if (i + CONCURRENT_SCANS < allServers.length) {
            await new Promise(resolve => setTimeout(resolve, SCAN_DELAY));
        }
    }
    
    console.log(`\n=== Rescan Complete ===`);
    console.log(`Checked: ${checked}`);
    console.log(`Online: ${online}`);
    console.log(`Offline: ${offline}`);
    console.log(`Next scan in 1 hour...\n`);
}

async function startRescanLoop() {
    console.log('🔄 Starting Rescan Service');
    console.log(`Will rescan all servers every ${RESCAN_INTERVAL/1000/60} minutes`);
    
    // Connect to database
    await database.connect();
    
    // Run first rescan immediately
    await rescanAll();
    
    // Schedule recurring rescans
    setInterval(async () => {
        try {
            await rescanAll();
        } catch (error) {
            console.error('[RESCAN] Error during rescan:', error);
        }
    }, RESCAN_INTERVAL);
}

// Handle graceful shutdown
process.on('SIGINT', async () => {
    console.log('\n[RESCAN] Shutting down...');
    await database.close();
    process.exit(0);
});

// Start the rescan service
startRescanLoop().catch(error => {
    console.error('[RESCAN] Fatal error:', error);
    process.exit(1);
});