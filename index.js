const fs = require('fs');
const simpleGit = require('simple-git');
const minecraftCheck = require('./minecraftCheck.js');
const masscan = require('./masscan.js');
const database = require('./database.js');
const config = require('./config.json');

async function scanPort() {
    await database.connect();
    
    if (config.scanPort.enabled) {
        if (config.java) {
            // Scan all Java ports (25565, 25566, 25567)
            const javaPorts = config.scanPort.ports.java;
            console.log(`[1] [Java] Scanning ${javaPorts.length} common ports: ${javaPorts.join(', ')}`);
            
            for (const port of javaPorts) {
                console.log(`[1] [Java] Scanning port ${port}...`);
                const newServers = await masscan(
                    `${config.sudo ? 'sudo ' : '' }masscan -p ${port} ${config.scanPort.range.java} --rate=${config.packetLimit} --excludefile exclude.conf -oJ -`, 
                    `[1] [Java:${port}]`,
                    'java'
                );
                if (newServers.length > 0) {
                    await minecraftCheck(newServers, `[1] [Java:${port}]`, 'java');
                }
            }
        }
        if (config.bedrock) {
            // Scan all Bedrock ports
            const bedrockPorts = config.scanPort.ports.bedrock;
            console.log(`[1] [Bedrock] Scanning ${bedrockPorts.length} ports: ${bedrockPorts.join(', ')}`);
            
            for (const port of bedrockPorts) {
                console.log(`[1] [Bedrock] Scanning port ${port}...`);
                const newServers = await masscan(
                    `${config.sudo ? 'sudo ' : '' }masscan -p U:${port} ${config.scanPort.range.bedrock} --rate=${config.packetLimit} --excludefile exclude.conf -oJ - --nmap-payloads nmap.txt`, 
                    `[1] [Bedrock:${port}]`,
                    'bedrock'
                );
                if (newServers.length > 0) {
                    await minecraftCheck(newServers, `[1] [Bedrock:${port}]`, 'bedrock');
                }
            }
        }
    }

    await known24s();
}

async function known24s() {
    if (config.scan24s.enabled) {
        console.log('[2] Gathering /24 subnets from previous scan...');
        
        if (config.java) {
            const subnets = await database.getUnique24Subnets('java');
            console.log(`[2] [Java] Found ${subnets.length} unique /24 subnets to scan`);
            
            // Write subnets to include file
            fs.writeFileSync('includeFile.txt', subnets.join('\n'));
            
            const portRange = config.scan24s.portRange.java / 2;
            
            // Scan around all common Java ports
            const javaPorts = config.scanPort.ports.java;
            const portList = [];
            
            for (const port of javaPorts) {
                portList.push(`${port - portRange}-${port - 1}`);
                portList.push(`${port + 1}-${port + portRange}`);
            }
            
            const newServers = await masscan(
                `${config.sudo ? 'sudo ' : '' }masscan -p ${portList.join(',')} --include-file includeFile.txt --rate=${config.packetLimit} --excludefile exclude.conf -oJ -`, 
                '[2] [Java]',
                'java'
            );
            
            if (newServers.length > 0) {
                await minecraftCheck(newServers, '[2] [Java]', 'java');
            }
        }
        
        if (config.bedrock) {
            const subnets = await database.getUnique24Subnets('bedrock');
            console.log(`[2] [Bedrock] Found ${subnets.length} unique /24 subnets to scan`);
            
            fs.writeFileSync('includeFile.txt', subnets.join('\n'));
            
            const portRange = config.scan24s.portRange.bedrock / 2;
            const bedrockPorts = config.scanPort.ports.bedrock;
            const portList = [];
            
            for (const port of bedrockPorts) {
                portList.push(`U:${port - portRange}-U:${port - 1}`);
                portList.push(`U:${port + 1}-U:${port + portRange}`);
            }
            
            const newServers = await masscan(
                `${config.sudo ? 'sudo ' : '' }masscan -p ${portList.join(',')} --include-file includeFile.txt --rate=${config.packetLimit} --excludefile exclude.conf -oJ - --nmap-payloads nmap.txt`, 
                '[2] [Bedrock]',
                'bedrock'
            );
            
            if (newServers.length > 0) {
                await minecraftCheck(newServers, '[2] [Bedrock]', 'bedrock');
            }
        }
    }

    await knownIps();
}

async function knownIps() {
    if (config.scanAllPorts.enabled) {
        console.log('[3] Gathering unique IPs from previous scans...');
        
        if (config.java) {
            const ips = await database.getUniqueIps('java');
            console.log(`[3] [Java] Found ${ips.length} unique IPs to scan`);
            
            fs.writeFileSync('includeFile.txt', ips.join('\n'));
            
            const portRange = config.scan24s.portRange.java / 2;
            const javaPorts = config.scanPort.ports.java;
            const portList = [];
            
            // Build port ranges excluding the common ports and their surrounding ranges
            for (const port of javaPorts) {
                portList.push(`1024-${port - portRange - 1}`);
                portList.push(`${port + portRange + 1}-65535`);
            }
            
            const newServers = await masscan(
                `${config.sudo ? 'sudo ' : '' }masscan -p ${portList.join(',')} --include-file includeFile.txt --rate=${config.packetLimit} --excludefile exclude.conf -oJ -`, 
                '[3] [Java]',
                'java'
            );
            
            if (newServers.length > 0) {
                await minecraftCheck(newServers, '[3] [Java]', 'java');
            }
        }
        
        if (config.bedrock) {
            const ips = await database.getUniqueIps('bedrock');
            console.log(`[3] [Bedrock] Found ${ips.length} unique IPs to scan`);
            
            fs.writeFileSync('includeFile.txt', ips.join('\n'));
            
            const portRange = config.scan24s.portRange.bedrock / 2;
            const bedrockPorts = config.scanPort.ports.bedrock;
            const portList = [];
            
            for (const port of bedrockPorts) {
                portList.push(`U:1024-U:${port - portRange - 1}`);
                portList.push(`U:${port + portRange + 1}-U:65535`);
            }
            
            const newServers = await masscan(
                `${config.sudo ? 'sudo ' : '' }masscan -p ${portList.join(',')} --include-file includeFile.txt --rate=${config.packetLimit} --excludefile exclude.conf -oJ - --nmap-payloads nmap.txt`, 
                '[3] [Bedrock]',
                'bedrock'
            );
            
            if (newServers.length > 0) {
                await minecraftCheck(newServers, '[3] [Bedrock]', 'bedrock');
            }
        }
    }

    // Show final stats
    const javaCount = await database.getServersCount('java');
    const bedrockCount = await database.getServersCount('bedrock');
    console.log(`\n=== SCAN COMPLETE ===`);
    console.log(`Total Java servers: ${javaCount}`);
    console.log(`Total Bedrock servers: ${bedrockCount}`);
    console.log(`Total servers: ${javaCount + bedrockCount}`);

    if (config.git.push) {
        try {
            // Export to binary file for git
            console.log('Exporting to binary file for git...');
            await exportToBinary();
            
            let git = new simpleGit();
            await git.addConfig('user.name', config.git.username);
            await git.addConfig('user.email', config.git.email);
            if ((await git.getRemotes()).find(a => a.name == 'origin')) await git.removeRemote('origin');
            await git.addRemote('origin', config.git.url);
            if (config.java) await git.add('ips');
            if (config.bedrock) await git.add('ips_b');
            await git.commit(String(Math.round((new Date()).getTime() / 1000)));
            await git.push('origin', config.git.branch);
            console.log('Pushed to repo.');
        } catch (err) {
            console.log('Error pushing to repo:', err);
        }
    }
    
    await database.close();
    process.exit();
}

async function exportToBinary() {
    if (config.java) {
        const servers = await database.getAllServers('java');
        const buffers = servers.map(s => {
            const splitIP = s.ip.split('.');
            return Buffer.from([
                parseInt(splitIP[0]),
                parseInt(splitIP[1]),
                parseInt(splitIP[2]),
                parseInt(splitIP[3]),
                Math.floor(s.port / 256),
                s.port % 256
            ]);
        });
        fs.writeFileSync('ips', Buffer.concat(buffers));
    }
    
    if (config.bedrock) {
        const servers = await database.getAllServers('bedrock');
        const buffers = servers.map(s => {
            const splitIP = s.ip.split('.');
            return Buffer.from([
                parseInt(splitIP[0]),
                parseInt(splitIP[1]),
                parseInt(splitIP[2]),
                parseInt(splitIP[3]),
                Math.floor(s.port / 256),
                s.port % 256
            ]);
        });
        fs.writeFileSync('ips_b', Buffer.concat(buffers));
    }
}

scanPort();