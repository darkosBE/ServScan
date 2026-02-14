# Minecraft Server Scanner

A comprehensive internet-wide Minecraft server scanner that discovers Java and Bedrock edition servers, saves them to MongoDB, and provides a Discord bot for querying.

## Features

- 🔍 **Internet-wide scanning** - Scans the entire internet for Minecraft servers
- 🎮 **Multi-edition support** - Java Edition (ports 25565, 25566, 25567) and Bedrock Edition
- 📊 **3-stage scanning**:
  1. Full internet scan on common ports
  2. /24 subnet scanning around discovered IPs
  3. Full port range scanning (optional)
- 💾 **MongoDB storage** - Saves server details including MOTD, version, player counts
- 🔄 **Auto-rescan** - Updates server status every hour
- 🤖 **Discord bot** - Query your database with slash commands

## Installation

### Prerequisites

1. **Node.js** (v16 or higher)
2. **MongoDB** (local or Atlas)
3. **masscan** (for scanning)
4. **libpcap** (required by masscan)

### Install Dependencies

#### Ubuntu/Debian:
```bash
# Install system dependencies
sudo apt-get update
sudo apt-get install -y git gcc make libpcap-dev

# Install masscan from source
git clone https://github.com/robertdavidgraham/masscan
cd masscan
make
sudo make install

# Verify installation
masscan --version
```

#### macOS:
```bash
brew install masscan libpcap
```

#### Install Node packages:
```bash
cd masscan
npm install
```

## Configuration

Edit `config.json`:

```json
{
    "git": {
        "push": false,
        "username": "",
        "email": "",
        "url": "",
        "branch": "main"
    },
    "mongodb": {
        "uri": "your-mongodb-uri",
        "database": "minecraft_scanner"
    },
    "discord": {
        "token": "your-discord-bot-token"
    },
    "packetLimit": 1000000,
    "rescans": 1,
    "rescanRate": 3000,
    "rescanTimeout": 5000,
    "scanPort": {
        "enabled": true,
        "range": {
            "java": "0.0.0.0/0",
            "bedrock": "0.0.0.0/0"
        },
        "ports": {
            "java": [25565, 25566, 25567],
            "bedrock": [19132]
        }
    },
    "scan24s": {
        "enabled": true,
        "portRange": {
            "java": 200,
            "bedrock": 200
        }
    },
    "scanAllPorts": {
        "enabled": false
    },
    "sudo": false,
    "java": true,
    "bedrock": false
}
```

### Configuration Options:

- **mongodb.uri**: Your MongoDB connection string
- **mongodb.database**: Database name
- **discord.token**: Discord bot token (optional)
- **packetLimit**: Packets per second for masscan (default: 1,000,000)
- **rescans**: How many times to verify each server
- **scanPort.enabled**: Enable Stage 1 (full internet scan)
- **scanPort.ports.java**: Array of Java ports to scan
- **scan24s.enabled**: Enable Stage 2 (/24 subnet scanning)
- **scanAllPorts.enabled**: Enable Stage 3 (full port range)
- **sudo**: Run masscan with sudo (required on most systems)
- **java/bedrock**: Enable scanning for specific editions

## Usage

### 1. Main Scanner (Finds New Servers)

Run the main scanner to discover new Minecraft servers:

```bash
# Run with sudo (recommended)
sudo node index.js

# Or if sudo is enabled in config:
node index.js
```

**What it does:**
- Stage 1: Scans entire internet (0.0.0.0/0) on ports 25565, 25566, 25567
- Stage 2: Scans /24 subnets around found IPs
- Stage 3: Scans all ports (if enabled)
- Verifies each server with Minecraft protocol
- Saves to MongoDB with MOTD, version, player count

**Console Output:**
```
Connected to MongoDB
[1] [Java:25565] Scanning port 25565...
[1] [Java:25565] New server found: 192.168.1.100:25565
[1] [Java:25565] ✓ New: 192.168.1.100:25565 - Welcome to My Server!
[1] [Java:25565] rate:203.88-kpps, 0.45% done, 4:45:16 remaining
```

### 2. Rescan Service (Updates Existing Servers)

In a **separate terminal**, run the rescan service to update server status every hour:

```bash
node rescan.js
```

**What it does:**
- Gets all servers from database
- Pings each server to check if online
- Updates MOTD, version, player count
- Marks offline servers
- Runs every hour automatically

**Console Output:**
```
🔄 Starting Rescan Service
Found 1543 servers to rescan
[RESCAN] ✓ Online: 192.168.1.100:25565 - Welcome to My Server! (42/100)
[RESCAN] Progress: 100/1543 (6%) - Online: 98, Offline: 2
```

### 3. Discord Bot (Query Database)

Create a Discord bot and run:

```bash
node bot.js
```

**Setup:**
1. Go to https://discord.com/developers/applications
2. Create New Application → Bot
3. Copy token to config.json
4. Enable "Message Content Intent"
5. Generate OAuth2 URL with `bot` and `applications.commands` scopes
6. Invite bot to your server

**Commands:**

| Command | Description | Example |
|---------|-------------|---------|
| `/help` | Show all commands | `/help` |
| `/stats` | Show database stats | `/stats` |
| `/random` | Get random server | `/random` |
| `/ping <ip> [port]` | Live ping Java server | `/ping ip:play.hypixel.net` |
| `/bedrockping <ip> [port]` | Live ping Bedrock | `/bedrockping ip:example.com port:19132` |
| `/search [options]` | Search Java DB | `/search version:"1.20" playercount:50` |
| `/bedrocksearch [options]` | Search Bedrock DB | `/bedrocksearch version:"1.19"` |

**Search Options:**
- `minimal`: Show compact results
- `sort`: Sort by players/newest/oldest
- `version`: Filter by Minecraft version
- `description`: Search MOTD text
- `playercount`: Minimum players online
- `page`: Page number for results

## File Structure

```
masscan/
├── index.js              # Main scanner (Stage 1-3)
├── rescan.js             # Hourly rescan service
├── bot.js                # Discord bot
├── masscan.js            # Masscan wrapper
├── minecraftCheck.js     # Minecraft protocol queries
├── database.js           # MongoDB connection
├── config.json           # Configuration
├── package.json          # Dependencies
├── exclude.conf          # IPs to exclude from scanning
├── nmap.txt              # UDP payloads for Bedrock
├── README.md             # This file
└── INSTALL.md            # Detailed installation guide
```

## Database Schema

**Collection: `servers`**

```javascript
{
    _id: ObjectId("..."),
    ip: "192.168.1.100",
    port: 25565,
    edition: "java",              // "java" or "bedrock"
    motd: "Welcome to My Server!",
    version: "1.20.1",
    protocol: 763,
    players: {
        online: 42,
        max: 100
    },
    gameMode: "Survival",         // Bedrock only
    hasFavicon: true,
    firstSeen: ISODate("2024-02-14T06:45:00Z"),
    lastSeen: ISODate("2024-02-14T07:45:00Z"),
    isOffline: false,             // Set by rescan if offline
    offlineSince: ISODate("...")
}
```

## Running All Services

For 24/7 operation, run each in a separate terminal:

```bash
# Terminal 1: Main scanner (finds new servers)
sudo node index.js

# Terminal 2: Rescan service (updates every hour)
node rescan.js

# Terminal 3: Discord bot
node bot.js
```

Or use PM2 for production:

```bash
# Install PM2
npm install -g pm2

# Start services
pm2 start index.js --name scanner
pm2 start rescan.js --name rescan
pm2 start bot.js --name discord-bot

# Save PM2 config
pm2 save
pm2 startup
```

## Troubleshooting

### "libpcap not found"
Install libpcap-dev: `sudo apt-get install libpcap-dev`

### "masscan: command not found"
Build from source or install via package manager

### "Cannot connect to MongoDB"
Check your MongoDB URI in config.json

### "Discord bot not responding"
- Verify token is correct
- Check bot has proper permissions
- Ensure "Message Content Intent" is enabled

### "Permission denied"
Run with sudo: `sudo node index.js`
Or set `"sudo": true` in config.json

## Performance Tips

1. **Reduce packet rate** if scanning is slow: `"packetLimit": 100000`
2. **Disable bedrock** if only scanning Java: `"bedrock": false`
3. **Use specific ports** instead of scanning all: `"ports": [25565]`
4. **Enable scan24s** after initial scan to find more servers
5. **Disable scanAllPorts** unless you really need all ports

## Legal Notice

⚠️ **Only scan networks you have permission to scan!**

- Internet-wide scanning may violate laws in some jurisdictions
- Check your local laws and ISP terms of service
- Use responsibly and ethically
- Consider excluding sensitive IP ranges in exclude.conf

## License

MIT License - See LICENSE file for details

## Support

For issues or questions, check:
- masscan documentation: https://github.com/robertdavidgraham/masscan
- MongoDB docs: https://docs.mongodb.com
- Discord.js guide: https://discordjs.guide