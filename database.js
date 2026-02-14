const { MongoClient } = require('mongodb');
const config = require('./config.json');

class Database {
    constructor() {
        this.uri = config.mongodb.uri;
        this.dbName = config.mongodb.database;
        this.client = null;
        this.db = null;
    }

    async connect() {
        this.client = new MongoClient(this.uri);
        await this.client.connect();
        this.db = this.client.db(this.dbName);
        console.log('Connected to MongoDB');
        
        // Create indexes
        await this.db.collection('servers').createIndex({ ip: 1, port: 1 }, { unique: true });
        await this.db.collection('servers').createIndex({ edition: 1 });
        await this.db.collection('servers').createIndex({ lastSeen: -1 });
        
        // Player indexes
        await this.db.collection('players').createIndex({ username: 1 }, { unique: true });
        await this.db.collection('players').createIndex({ uuid: 1 });
        await this.db.collection('players').createIndex({ lastSeen: -1 });
        await this.db.collection('player_history').createIndex({ playerId: 1, timestamp: -1 });
        await this.db.collection('player_history').createIndex({ serverIp: 1, serverPort: 1 });
    }

    async saveServer(ip, port, edition = 'java', info = null) {
        const collection = this.db.collection('servers');
        
        const updateDoc = {
            $set: {
                lastSeen: new Date()
            },
            $setOnInsert: {
                ip,
                port,
                edition,
                firstSeen: new Date()
            }
        };
        
        if (info) {
            if (info.motd) updateDoc.$set.motd = info.motd;
            if (info.version) updateDoc.$set.version = info.version;
            if (info.protocol) updateDoc.$set.protocol = info.protocol;
            if (info.players) updateDoc.$set.players = info.players;
            if (info.gameMode) updateDoc.$set.gameMode = info.gameMode;
            if (info.favicon !== undefined) updateDoc.$set.hasFavicon = info.favicon;
            if (info.samplePlayers) updateDoc.$set.samplePlayers = info.samplePlayers;
        }
        
        const result = await collection.updateOne(
            { ip, port },
            updateDoc,
            { upsert: true }
        );
        
        return result.upsertedCount > 0;
    }

    async savePlayer(playerData) {
        const collection = this.db.collection('players');
        const historyCollection = this.db.collection('player_history');
        
        // Save/update player
        const result = await collection.updateOne(
            { username: playerData.username },
            {
                $set: {
                    username: playerData.username,
                    uuid: playerData.uuid,
                    lastSeen: new Date(),
                    lastServer: playerData.serverIp,
                    lastServerPort: playerData.serverPort
                },
                $setOnInsert: {
                    firstSeen: new Date()
                }
            },
            { upsert: true }
        );
        
        // Add to history
        await historyCollection.insertOne({
            playerId: playerData.username,
            playerUuid: playerData.uuid,
            serverIp: playerData.serverIp,
            serverPort: playerData.serverPort,
            timestamp: new Date()
        });
        
        return result.upsertedCount > 0;
    }

    async findPlayer(username) {
        const collection = this.db.collection('players');
        return await collection.findOne({ 
            username: { $regex: new RegExp('^' + username + '$', 'i') } 
        });
    }

    async getPlayerHistory(username, limit = 20) {
        const historyCollection = this.db.collection('player_history');
        const serversCollection = this.db.collection('servers');
        
        const history = await historyCollection
            .find({ playerId: { $regex: new RegExp('^' + username + '$', 'i') } })
            .sort({ timestamp: -1 })
            .limit(limit)
            .toArray();
        
        // Enrich with server info
        for (const entry of history) {
            const server = await serversCollection.findOne({
                ip: entry.serverIp,
                port: entry.serverPort
            });
            if (server) {
                entry.serverMotd = server.motd;
                entry.serverVersion = server.version;
            }
        }
        
        return history;
    }

    async searchPlayers(query, limit = 10) {
        const collection = this.db.collection('players');
        return await collection
            .find({ 
                username: { $regex: query, $options: 'i' } 
            })
            .limit(limit)
            .toArray();
    }

    async getAllServers(edition = 'java') {
        const collection = this.db.collection('servers');
        return await collection.find({ edition }).toArray();
    }

    async getServersCount(edition = null) {
        const collection = this.db.collection('servers');
        const query = edition ? { edition } : {};
        return await collection.countDocuments(query);
    }

    async getPlayersCount() {
        return await this.db.collection('players').countDocuments();
    }

    async getUnique24Subnets(edition = 'java') {
        const collection = this.db.collection('servers');
        const servers = await collection.find({ edition }).toArray();
        
        const subnets = new Set();
        for (const server of servers) {
            const octets = server.ip.split('.');
            subnets.add(`${octets[0]}.${octets[1]}.${octets[2]}.0/24`);
        }
        
        return Array.from(subnets);
    }

    async getUniqueIps(edition = 'java') {
        const collection = this.db.collection('servers');
        const servers = await collection.find({ edition }).toArray();
        
        const ips = new Set();
        for (const server of servers) {
            ips.add(server.ip);
        }
        
        return Array.from(ips);
    }

    async markOffline(ip, port) {
        const collection = this.db.collection('servers');
        await collection.updateOne(
            { ip, port },
            { 
                $set: { 
                    lastSeen: new Date(),
                    isOffline: true,
                    offlineSince: new Date()
                }
            }
        );
    }

    async getOnlineServers(edition = null) {
        const collection = this.db.collection('servers');
        const query = { $or: [{ isOffline: { $exists: false } }, { isOffline: false }] };
        if (edition) query.edition = edition;
        return await collection.find(query).toArray();
    }

    async close() {
        if (this.client) {
            await this.client.close();
        }
    }
}

module.exports = new Database();