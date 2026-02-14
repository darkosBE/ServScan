# Minecraft Server Scanner

Internet-wide Minecraft server scanner using masscan. Saves directly to MongoDB.

## Installation

```bash
# Install masscan first
# Ubuntu/Debian:
sudo apt-get install masscan

# macOS:
brew install masscan

# From source:
git clone https://github.com/robertdavidgraham/masscan
cd masscan
make
sudo make install

# Install Node.js packages
npm install
```

## How It Works

1. **Stage 1** (`scanPort`): Full 0.0.0.0/0 scan on port 25565 (Java) or 19132 (Bedrock)
2. **Stage 2** (`scan24s`): Scan /24 subnets on nearby ports
3. **Stage 3** (`scanAllPorts`): Scan all ports 1024-65535 on discovered IPs

Each found server is verified using Minecraft protocol:
- Java: Server List Ping (TCP)
- Bedrock: RakNet Unconnected ping (UDP)

## Usage

```bash
# Update config.json with your MongoDB URI
# Run the scanner
node index.js
```

## Config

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
        "port": {
            "java": 25565,
            "bedrock": 19132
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

## Database Schema

**Collection: `servers`**
```json
{
    "ip": "192.168.1.1",
    "port": 25565,
    "edition": "java",
    "firstSeen": ISODate("2024-01-01T00:00:00Z"),
    "lastSeen": ISODate("2024-01-01T00:00:00Z")
}
```

## License

MIT