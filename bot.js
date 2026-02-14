const { Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { MongoClient } = require('mongodb');
const net = require('net');
const dgram = require('dgram');
const config = require('./config.json');

// Initialize Discord client
const client = new Client({ 
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages
    ]
});

// MongoDB connection
let db;
let serversCollection;
let playersCollection;
let historyCollection;

async function connectDB() {
    const mongoClient = new MongoClient(config.mongodb.uri);
    await mongoClient.connect();
    db = mongoClient.db(config.mongodb.database);
    serversCollection = db.collection('servers');
    playersCollection = db.collection('players');
    historyCollection = db.collection('history');
    console.log('Discord bot connected to MongoDB');
}

// Color palette for beautiful embeds
const COLORS = {
    PRIMARY: 0x5865F2,    // Discord Blurple
    SUCCESS: 0x57F287,    // Green
    WARNING: 0xFEE75C,    // Yellow
    ERROR: 0xED4245,      // Red
    JAVA: 0x00AA00,       // Minecraft Green
    BEDROCK: 0x00D4FF,    // Cyan
    INFO: 0x5865F2,       // Blue
    PURPLE: 0x9B59B6,     // Purple for players
    GOLD: 0xF1C40F        // Gold for special
};

// Emojis for visual enhancement
const EMOJI = {
    JAVA: '☕',
    BEDROCK: '🟦',
    PLAYER: '👤',
    ONLINE: '🟢',
    OFFLINE: '🔴',
    SEARCH: '🔍',
    STATS: '📊',
    RANDOM: '🎲',
    PING: '📡',
    CLOCK: '🕐',
    SERVER: '🖥️',
    GLOBE: '🌍',
    VERSION: '📦',
    USERS: '👥',
    HISTORY: '📜',
    FIRE: '🔥',
    STAR: '⭐',
    TROPHY: '🏆',
    CHECK: '✅',
    CROSS: '❌'
};

// Query Java server with better error handling
async function queryJavaServer(ip, port = 25565) {
    return new Promise((resolve) => {
        const socket = new net.Socket();
        let data = Buffer.alloc(0);
        
        socket.setTimeout(5000);
        
        socket.connect(port, ip, () => {
            // Send handshake
            const host = Buffer.from(ip);
            const packet = Buffer.concat([
                Buffer.from([0x00]),
                Buffer.from([0x00]),
                Buffer.from([host.length]),
                host,
                Buffer.from([(port >> 8) & 0xFF, port & 0xFF]),
                Buffer.from([0x01]),
                Buffer.from([0x01, 0x00])
            ]);
            socket.write(Buffer.concat([Buffer.from([packet.length]), packet]));
        });
        
        socket.on('data', (chunk) => {
            data = Buffer.concat([data, chunk]);
            try {
                let offset = 0;
                const length = data[offset++];
                const packetId = data[offset++];
                if (packetId === 0) {
                    const jsonLength = (data[offset++] << 8) | data[offset++];
                    const jsonStr = data.slice(offset, offset + jsonLength).toString();
                    const status = JSON.parse(jsonStr);
                    
                    let motd = '';
                    if (typeof status.description === 'string') motd = status.description;
                    else if (status.description?.text) motd = status.description.text;
                    else if (status.description?.extra) motd = status.description.extra.map(e => e.text).join('');
                    
                    socket.destroy();
                    resolve({
                        online: true,
                        version: status.version?.name || 'Unknown',
                        protocol: status.version?.protocol || 0,
                        motd: motd.replace(/§[0-9a-fk-or]/gi, '').substring(0, 500),
                        players: {
                            online: status.players?.online || 0,
                            max: status.players?.max || 0,
                            sample: status.players?.sample || []
                        },
                        favicon: status.favicon ? true : false
                    });
                }
            } catch (e) {}
        });
        
        socket.on('error', () => resolve({ online: false }));
        socket.on('timeout', () => { socket.destroy(); resolve({ online: false }); });
        socket.on('close', () => resolve({ online: false }));
    });
}

// Query Bedrock server
async function queryBedrockServer(ip, port = 19132) {
    return new Promise((resolve) => {
        const socket = dgram.createSocket('udp4');
        const magic = Buffer.from('00ffff00fefefefefdfdfdfd12345678', 'hex');
        const time = Buffer.allocUnsafe(8);
        time.writeBigInt64BE(BigInt(Date.now()), 0);
        const guid = Buffer.allocUnsafe(8);
        for (let i = 0; i < 8; i++) guid.writeUInt8(Math.floor(Math.random() * 256), i);
        const packet = Buffer.concat([Buffer.from([0x01]), time, magic, guid]);
        
        socket.setTimeout(5000);
        
        socket.send(packet, port, ip, (err) => {
            if (err) {
                socket.close();
                resolve({ online: false });
            }
        });
        
        socket.on('message', (msg) => {
            socket.close();
            try {
                if (msg[0] !== 0x1c || msg.length < 35) return resolve({ online: false });
                msg = msg.slice(33);
                const len = msg.slice(0, 2).readUInt16BE();
                const data = msg.slice(2, len + 2).toString().split(';');
                
                resolve({
                    online: true,
                    edition: data[0],
                    motd: (data[1] || '').replace(/§[0-9a-fk-or]/gi, ''),
                    version: data[3] || 'Unknown',
                    protocol: data[2] || '0',
                    players: { online: parseInt(data[4]) || 0, max: parseInt(data[5]) || 0 },
                    gameMode: data[8] || 'Unknown'
                });
            } catch (e) {
                resolve({ online: false });
            }
        });
        
        socket.on('error', () => resolve({ online: false }));
        socket.on('timeout', () => { socket.close(); resolve({ online: false }); });
    });
}

client.on('ready', async () => {
    console.log(`Discord bot logged in as ${client.user.tag}`);
    
    // Set bot activity
    client.user.setActivity('Minecraft servers', { type: 3 }); // Watching
    
    // Register slash commands
    const commands = [
        new SlashCommandBuilder()
            .setName('help')
            .setDescription('Shows all available commands'),
        
        new SlashCommandBuilder()
            .setName('stats')
            .setDescription('Shows comprehensive database statistics'),
        
        new SlashCommandBuilder()
            .setName('random')
            .setDescription('Gets a random online server')
            .addStringOption(option => 
                option.setName('edition')
                    .setDescription('Server edition')
                    .addChoices(
                        { name: 'Java Edition', value: 'java' },
                        { name: 'Bedrock Edition', value: 'bedrock' }
                    )),
        
        new SlashCommandBuilder()
            .setName('ping')
            .setDescription('Pings a Java Edition server live')
            .addStringOption(option => 
                option.setName('ip').setDescription('Server IP address').setRequired(true))
            .addIntegerOption(option => 
                option.setName('port').setDescription('Server port (default: 25565)')),
        
        new SlashCommandBuilder()
            .setName('bedrockping')
            .setDescription('Pings a Bedrock Edition server live')
            .addStringOption(option => 
                option.setName('ip').setDescription('Server IP address').setRequired(true))
            .addIntegerOption(option => 
                option.setName('port').setDescription('Server port (default: 19132)')),
        
        new SlashCommandBuilder()
            .setName('search')
            .setDescription('Search servers in the database with advanced filters')
            .addStringOption(option => 
                option.setName('edition')
                    .setDescription('Server edition')
                    .addChoices(
                        { name: 'Java Edition', value: 'java' },
                        { name: 'Bedrock Edition', value: 'bedrock' }
                    ))
            .addStringOption(option => 
                option.setName('version').setDescription('Minecraft version (e.g., 1.21)'))
            .addStringOption(option => 
                option.setName('motd').setDescription('Text in server MOTD/description'))
            .addIntegerOption(option => 
                option.setName('min_players').setDescription('Minimum online players'))
            .addIntegerOption(option => 
                option.setName('max_players').setDescription('Maximum player limit'))
            .addStringOption(option => 
                option.setName('sort').setDescription('Sort results by')
                    .addChoices(
                        { name: 'Most Players', value: 'players_desc' },
                        { name: 'Least Players', value: 'players_asc' },
                        { name: 'Newest First', value: 'newest' },
                        { name: 'Oldest First', value: 'oldest' },
                        { name: 'Recently Seen', value: 'recent' }
                    ))
            .addIntegerOption(option => 
                option.setName('page').setDescription('Page number (default: 1)')),
        
        new SlashCommandBuilder()
            .setName('player')
            .setDescription('Find a player and view their complete history')
            .addStringOption(option => 
                option.setName('username').setDescription('Minecraft username or UUID').setRequired(true))
            .addIntegerOption(option => 
                option.setName('page').setDescription('History page number (default: 1)')),
        
        new SlashCommandBuilder()
            .setName('server')
            .setDescription('Get detailed information about a server in the database')
            .addStringOption(option => 
                option.setName('ip').setDescription('Server IP address').setRequired(true))
            .addIntegerOption(option => 
                option.setName('port').setDescription('Server port (default: 25565)')),
        
        new SlashCommandBuilder()
            .setName('top')
            .setDescription('View top servers by various metrics')
            .addStringOption(option => 
                option.setName('metric')
                    .setDescription('What to rank by')
                    .addChoices(
                        { name: 'Most Players Online', value: 'players' },
                        { name: 'Highest Capacity', value: 'capacity' },
                        { name: 'Most Popular (History)', value: 'popular' }
                    )
                    .setRequired(true))
            .addStringOption(option => 
                option.setName('edition')
                    .setDescription('Server edition')
                    .addChoices(
                        { name: 'Java Edition', value: 'java' },
                        { name: 'Bedrock Edition', value: 'bedrock' },
                        { name: 'Both', value: 'all' }
                    ))
            .addIntegerOption(option => 
                option.setName('limit').setDescription('Number of results (max 25, default: 10)'))
    ];
    
    await client.application.commands.set(commands);
    console.log('Slash commands registered');
});

client.on('interactionCreate', async (interaction) => {
    if (!interaction.isCommand()) return;
    
    const { commandName, options } = interaction;
    
    try {
        switch (commandName) {
            case 'help':
                await handleHelp(interaction);
                break;
            case 'stats':
                await handleStats(interaction);
                break;
            case 'random':
                await handleRandom(interaction, options);
                break;
            case 'ping':
                await handlePing(interaction, options);
                break;
            case 'bedrockping':
                await handleBedrockPing(interaction, options);
                break;
            case 'search':
                await handleSearch(interaction, options);
                break;
            case 'player':
                await handlePlayer(interaction, options);
                break;
            case 'server':
                await handleServer(interaction, options);
                break;
            case 'top':
                await handleTop(interaction, options);
                break;
        }
    } catch (error) {
        console.error('Command error:', error);
        const errorEmbed = new EmbedBuilder()
            .setTitle(`${EMOJI.CROSS} Error`)
            .setDescription('An error occurred while processing your command.')
            .setColor(COLORS.ERROR)
            .setTimestamp();
        
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ embeds: [errorEmbed] });
        } else {
            await interaction.reply({ embeds: [errorEmbed], ephemeral: true });
        }
    }
});

async function handleHelp(interaction) {
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI.SERVER} Minecraft Server Scanner Bot`)
        .setDescription('Explore thousands of scanned Minecraft servers and player data')
        .setColor(COLORS.PRIMARY)
        .setThumbnail(client.user.displayAvatarURL())
        .addFields(
            {
                name: `${EMOJI.STATS} Information Commands`,
                value: '`/stats` - View comprehensive database statistics\n`/help` - Show this help message',
                inline: false
            },
            {
                name: `${EMOJI.SEARCH} Server Commands`,
                value: '`/search` - Search servers with advanced filters\n`/server <ip>` - Get detailed server info\n`/random` - Get a random online server\n`/top <metric>` - View top servers by ranking',
                inline: false
            },
            {
                name: `${EMOJI.PING} Live Query Commands`,
                value: '`/ping <ip>` - Ping a Java server in real-time\n`/bedrockping <ip>` - Ping a Bedrock server in real-time',
                inline: false
            },
            {
                name: `${EMOJI.PLAYER} Player Commands`,
                value: '`/player <username>` - View player info and server history',
                inline: false
            }
        )
        .setFooter({ text: `Scanner actively monitoring servers • Use /stats for database info` })
        .setTimestamp();
    
    await interaction.reply({ embeds: [embed] });
}

async function handleStats(interaction) {
    await interaction.deferReply();
    
    // Get comprehensive stats
    const [javaCount, bedrockCount, totalPlayers, playerHistory] = await Promise.all([
        serversCollection.countDocuments({ edition: 'java' }),
        serversCollection.countDocuments({ edition: 'bedrock' }),
        playersCollection.countDocuments(),
        historyCollection.countDocuments()
    ]);
    
    const totalServers = javaCount + bedrockCount;
    
    // Get servers with players
    const javaOnline = await serversCollection.countDocuments({ 
        edition: 'java', 
        'players.online': { $gt: 0 }
    });
    
    const bedrockOnline = await serversCollection.countDocuments({ 
        edition: 'bedrock', 
        'players.online': { $gt: 0 }
    });
    
    // Get total players currently online
    const totalPlayersOnline = await serversCollection.aggregate([
        { $group: { _id: null, total: { $sum: '$players.online' } } }
    ]).toArray();
    
    const playersOnlineCount = totalPlayersOnline[0]?.total || 0;
    
    // Get most recent server
    const recentServer = await serversCollection.findOne(
        {},
        { sort: { lastSeen: -1 } }
    );
    
    // Get most popular version
    const topVersion = await serversCollection.aggregate([
        { $match: { version: { $exists: true, $ne: null } } },
        { $group: { _id: '$version', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 1 }
    ]).toArray();
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI.STATS} Database Statistics`)
        .setDescription('Comprehensive overview of scanned Minecraft servers')
        .setColor(COLORS.INFO)
        .setThumbnail(client.user.displayAvatarURL())
        .addFields(
            {
                name: `${EMOJI.SERVER} Total Servers`,
                value: `\`\`\`${totalServers.toLocaleString()}\`\`\``,
                inline: true
            },
            {
                name: `${EMOJI.JAVA} Java Edition`,
                value: `\`\`\`${javaCount.toLocaleString()}\`\`\``,
                inline: true
            },
            {
                name: `${EMOJI.BEDROCK} Bedrock Edition`,
                value: `\`\`\`${bedrockCount.toLocaleString()}\`\`\``,
                inline: true
            },
            {
                name: `${EMOJI.ONLINE} Servers w/ Players`,
                value: `Java: \`${javaOnline.toLocaleString()}\`\nBedrock: \`${bedrockOnline.toLocaleString()}\``,
                inline: true
            },
            {
                name: `${EMOJI.USERS} Players Online Now`,
                value: `\`\`\`${playersOnlineCount.toLocaleString()}\`\`\``,
                inline: true
            },
            {
                name: `${EMOJI.PLAYER} Unique Players`,
                value: `\`\`\`${totalPlayers.toLocaleString()}\`\`\``,
                inline: true
            },
            {
                name: `${EMOJI.HISTORY} Player Sessions`,
                value: `\`\`\`${playerHistory.toLocaleString()}\`\`\``,
                inline: true
            },
            {
                name: `${EMOJI.VERSION} Most Popular Version`,
                value: topVersion[0] ? `\`${topVersion[0]._id}\` (${topVersion[0].count.toLocaleString()} servers)` : '`Unknown`',
                inline: true
            },
            {
                name: `${EMOJI.CLOCK} Last Server Seen`,
                value: recentServer?.lastSeen ? `<t:${Math.floor(recentServer.lastSeen.getTime() / 1000)}:R>` : '`Unknown`',
                inline: true
            }
        )
        .setFooter({ text: 'Live data from MongoDB' })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleRandom(interaction, options) {
    await interaction.deferReply();
    
    const edition = options.getString('edition') || 'java';
    
    // Get random server with players
    const server = await serversCollection.aggregate([
        { $match: { edition: edition, 'players.online': { $gt: 0 } } },
        { $sample: { size: 1 } }
    ]).next();
    
    if (!server) {
        const embed = new EmbedBuilder()
            .setTitle(`${EMOJI.CROSS} No Servers Found`)
            .setDescription(`No ${edition} servers with players found in the database.`)
            .setColor(COLORS.ERROR)
            .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    
    const emoji = edition === 'java' ? EMOJI.JAVA : EMOJI.BEDROCK;
    const color = edition === 'java' ? COLORS.JAVA : COLORS.BEDROCK;
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI.RANDOM} Random ${edition === 'java' ? 'Java' : 'Bedrock'} Server`)
        .setColor(color)
        .addFields(
            {
                name: `${EMOJI.GLOBE} Server Address`,
                value: `\`\`\`${server.ip}:${server.port}\`\`\``,
                inline: false
            },
            {
                name: `${EMOJI.VERSION} Version`,
                value: `\`${server.version || 'Unknown'}\``,
                inline: true
            },
            {
                name: `${EMOJI.USERS} Players`,
                value: `\`${server.players?.online || 0}/${server.players?.max || 0}\``,
                inline: true
            },
            {
                name: `${EMOJI.ONLINE} Status`,
                value: '`Online`',
                inline: true
            },
            {
                name: `${emoji} Server Description`,
                value: server.motd ? `\`\`\`${server.motd.substring(0, 200)}${server.motd.length > 200 ? '...' : ''}\`\`\`` : '`No description available`',
                inline: false
            }
        )
        .setFooter({ text: `First discovered: ${server.firstSeen?.toLocaleDateString() || 'Unknown'} • Last seen: ${server.lastSeen?.toLocaleDateString() || 'Unknown'}` })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [embed] });
}

async function handlePing(interaction, options) {
    await interaction.deferReply();
    
    const ip = options.getString('ip');
    const port = options.getInteger('port') || 25565;
    
    const loadingEmbed = new EmbedBuilder()
        .setTitle(`${EMOJI.PING} Pinging Server...`)
        .setDescription(`Querying \`${ip}:${port}\`...`)
        .setColor(COLORS.WARNING);
    
    await interaction.editReply({ embeds: [loadingEmbed] });
    
    const result = await queryJavaServer(ip, port);
    
    if (!result.online) {
        const embed = new EmbedBuilder()
            .setTitle(`${EMOJI.OFFLINE} Server Offline`)
            .setDescription(`\`${ip}:${port}\` is not responding or offline.`)
            .setColor(COLORS.ERROR)
            .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI.ONLINE} ${ip}:${port}`)
        .setColor(COLORS.SUCCESS)
        .addFields(
            {
                name: `${EMOJI.VERSION} Version`,
                value: `\`${result.version}\``,
                inline: true
            },
            {
                name: `${EMOJI.USERS} Players`,
                value: `\`${result.players.online}/${result.players.max}\``,
                inline: true
            },
            {
                name: '📦 Protocol',
                value: `\`${result.protocol}\``,
                inline: true
            },
            {
                name: `${EMOJI.JAVA} MOTD`,
                value: result.motd ? `\`\`\`${result.motd}\`\`\`` : '`No description`',
                inline: false
            }
        )
        .setFooter({ text: `Live ping • ${result.favicon ? '✅ Has Favicon' : '❌ No Favicon'}` })
        .setTimestamp();
    
    // Add player list if available
    if (result.players.sample && result.players.sample.length > 0) {
        const playerList = result.players.sample
            .slice(0, 10)
            .map(p => `• ${p.name}`)
            .join('\n');
        
        embed.addFields({
            name: `${EMOJI.PLAYER} Online Players (${Math.min(result.players.sample.length, 10)}/${result.players.online})`,
            value: `\`\`\`${playerList}\`\`\``,
            inline: false
        });
    }
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleBedrockPing(interaction, options) {
    await interaction.deferReply();
    
    const ip = options.getString('ip');
    const port = options.getInteger('port') || 19132;
    
    const loadingEmbed = new EmbedBuilder()
        .setTitle(`${EMOJI.PING} Pinging Bedrock Server...`)
        .setDescription(`Querying \`${ip}:${port}\`...`)
        .setColor(COLORS.WARNING);
    
    await interaction.editReply({ embeds: [loadingEmbed] });
    
    const result = await queryBedrockServer(ip, port);
    
    if (!result.online) {
        const embed = new EmbedBuilder()
            .setTitle(`${EMOJI.OFFLINE} Server Offline`)
            .setDescription(`\`${ip}:${port}\` is not responding or offline.`)
            .setColor(COLORS.ERROR)
            .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI.ONLINE} ${ip}:${port}`)
        .setColor(COLORS.BEDROCK)
        .addFields(
            {
                name: `${EMOJI.VERSION} Version`,
                value: `\`${result.version}\``,
                inline: true
            },
            {
                name: `${EMOJI.USERS} Players`,
                value: `\`${result.players.online}/${result.players.max}\``,
                inline: true
            },
            {
                name: '🎮 Game Mode',
                value: `\`${result.gameMode}\``,
                inline: true
            },
            {
                name: `${EMOJI.BEDROCK} MOTD`,
                value: result.motd ? `\`\`\`${result.motd}\`\`\`` : '`No description`',
                inline: false
            }
        )
        .setFooter({ text: `Live ping • Edition: ${result.edition || 'Bedrock'}` })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleSearch(interaction, options) {
    await interaction.deferReply();
    
    const query = {};
    
    // Build query
    const edition = options.getString('edition');
    if (edition) query.edition = edition;
    
    const version = options.getString('version');
    if (version) query.version = { $regex: version, $options: 'i' };
    
    const motd = options.getString('motd');
    if (motd) query.motd = { $regex: motd, $options: 'i' };
    
    const minPlayers = options.getInteger('min_players');
    if (minPlayers) query['players.online'] = { $gte: minPlayers };
    
    const maxPlayers = options.getInteger('max_players');
    if (maxPlayers) {
        if (query['players.max']) query['players.max'].$lte = maxPlayers;
        else query['players.max'] = { $lte: maxPlayers };
    }
    
    // Handle sorting
    const sort = {};
    const sortOption = options.getString('sort') || 'players_desc';
    switch (sortOption) {
        case 'players_desc':
            sort['players.online'] = -1;
            break;
        case 'players_asc':
            sort['players.online'] = 1;
            break;
        case 'newest':
            sort.firstSeen = -1;
            break;
        case 'oldest':
            sort.firstSeen = 1;
            break;
        case 'recent':
            sort.lastSeen = -1;
            break;
    }
    
    const page = options.getInteger('page') || 1;
    const perPage = 5;
    const skip = (page - 1) * perPage;
    
    // Execute search
    const [servers, total] = await Promise.all([
        serversCollection.find(query).sort(sort).skip(skip).limit(perPage).toArray(),
        serversCollection.countDocuments(query)
    ]);
    
    if (servers.length === 0) {
        const embed = new EmbedBuilder()
            .setTitle(`${EMOJI.SEARCH} No Results`)
            .setDescription('No servers found matching your search criteria.')
            .setColor(COLORS.ERROR)
            .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    
    const totalPages = Math.ceil(total / perPage);
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI.SEARCH} Server Search Results`)
        .setDescription(`Found **${total.toLocaleString()}** servers • Page ${page}/${totalPages}`)
        .setColor(COLORS.INFO)
        .setFooter({ text: `Showing ${servers.length} of ${total.toLocaleString()} servers` })
        .setTimestamp();
    
    for (const server of servers) {
        const emoji = server.edition === 'java' ? EMOJI.JAVA : EMOJI.BEDROCK;
        const statusEmoji = (server.players?.online || 0) > 0 ? EMOJI.ONLINE : EMOJI.OFFLINE;
        
        embed.addFields({
            name: `${emoji} ${server.ip}:${server.port} ${statusEmoji}`,
            value: `**Players:** \`${server.players?.online || 0}/${server.players?.max || 0}\` • **Version:** \`${server.version || 'Unknown'}\`\n**MOTD:** ${server.motd ? server.motd.substring(0, 80) + (server.motd.length > 80 ? '...' : '') : '*No description*'}`,
            inline: false
        });
    }
    
    await interaction.editReply({ embeds: [embed] });
}

async function handlePlayer(interaction, options) {
    await interaction.deferReply();
    
    const username = options.getString('username');
    const page = options.getInteger('page') || 1;
    
    const loadingEmbed = new EmbedBuilder()
        .setTitle(`${EMOJI.SEARCH} Searching...`)
        .setDescription(`Looking for player \`${username}\`...`)
        .setColor(COLORS.WARNING);
    
    await interaction.editReply({ embeds: [loadingEmbed] });
    
    // Find player (search by name or UUID)
    const player = await playersCollection.findOne({
        $or: [
            { name: { $regex: new RegExp(`^${username}$`, 'i') } },
            { id: username }
        ]
    });
    
    if (!player) {
        const embed = new EmbedBuilder()
            .setTitle(`${EMOJI.CROSS} Player Not Found`)
            .setDescription(`Player \`${username}\` not found in database.`)
            .setColor(COLORS.ERROR)
            .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    
    // Get player history count
    const historyCount = await historyCollection.countDocuments({
        $or: [
            { playerId: player._id },
            { playerId: player.id }
        ]
    });
    
    // Get player history with pagination
    const perPage = 10;
    const skip = (page - 1) * perPage;
    
    const history = await historyCollection.aggregate([
        {
            $match: {
                $or: [
                    { playerId: player._id },
                    { playerId: player.id }
                ]
            }
        },
        { $sort: { lastSession: -1 } },
        { $skip: skip },
        { $limit: perPage },
        {
            $lookup: {
                from: 'servers',
                let: { serverId: '$serverId' },
                pipeline: [
                    { $match: { $expr: { $eq: ['$_id', '$$serverId'] } } }
                ],
                as: 'serverInfo'
            }
        },
        { $unwind: { path: '$serverInfo', preserveNullAndEmptyArrays: true } }
    ]).toArray();
    
    const totalPages = Math.ceil(historyCount / perPage);
    
    const embed = new EmbedBuilder()
        .setTitle(`${EMOJI.PLAYER} ${player.name}`)
        .setDescription(`Complete player profile and server history`)
        .setColor(COLORS.PURPLE)
        .addFields(
            {
                name: '🆔 UUID',
                value: `\`\`\`${player.id || 'Unknown'}\`\`\``,
                inline: false
            },
            {
                name: `${EMOJI.HISTORY} Total Sessions`,
                value: `\`${historyCount.toLocaleString()}\``,
                inline: true
            },
            {
                name: `${EMOJI.CLOCK} Last Seen`,
                value: history[0]?.lastSession ? `<t:${Math.floor(new Date(history[0].lastSession).getTime() / 1000)}:R>` : '`Unknown`',
                inline: true
            }
        );
    
    // Add server history
    if (history.length > 0) {
        let historyText = '';
        for (let i = 0; i < history.length; i++) {
            const entry = history[i];
            const server = entry.serverInfo;
            const timeAgo = `<t:${Math.floor(entry.lastSession / 1000)}:R>`;
            
            if (server) {
                const motdPreview = server.motd ? server.motd.substring(0, 30) : 'Unknown';
                historyText += `**${skip + i + 1}.** \`${server.ip}:${server.port}\` - ${motdPreview}${server.motd && server.motd.length > 30 ? '...' : ''}\n*Last session: ${timeAgo}*\n\n`;
            } else {
                historyText += `**${skip + i + 1}.** Server not found\n*Last session: ${timeAgo}*\n\n`;
            }
        }
        
        embed.addFields({
            name: `${EMOJI.HISTORY} Server History ${totalPages > 1 ? `(Page ${page}/${totalPages})` : ''}`,
            value: historyText || 'No history available',
            inline: false
        });
    } else {
        embed.addFields({
            name: `${EMOJI.HISTORY} Server History`,
            value: '*No server history found for this player.*',
            inline: false
        });
    }
    
    embed.setFooter({ text: `Player found in ${historyCount.toLocaleString()} server${historyCount !== 1 ? 's' : ''}` })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleServer(interaction, options) {
    await interaction.deferReply();
    
    const ip = options.getString('ip');
    const port = options.getInteger('port') || 25565;
    
    const server = await serversCollection.findOne({ ip, port });
    
    if (!server) {
        const embed = new EmbedBuilder()
            .setTitle(`${EMOJI.CROSS} Server Not Found`)
            .setDescription(`Server \`${ip}:${port}\` not found in database.\n\nTry using \`/ping ${ip}\` to query it live!`)
            .setColor(COLORS.ERROR)
            .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
        return;
    }
    
    // Get player count from history
    const uniquePlayers = await historyCollection.countDocuments({
        serverId: server._id
    });
    
    const emoji = server.edition === 'java' ? EMOJI.JAVA : EMOJI.BEDROCK;
    const color = server.edition === 'java' ? COLORS.JAVA : COLORS.BEDROCK;
    
    const embed = new EmbedBuilder()
        .setTitle(`${emoji} ${server.ip}:${server.port}`)
        .setDescription('Detailed server information from database')
        .setColor(color)
        .addFields(
            {
                name: `${EMOJI.VERSION} Version`,
                value: `\`${server.version || 'Unknown'}\``,
                inline: true
            },
            {
                name: `${EMOJI.USERS} Current Players`,
                value: `\`${server.players?.online || 0}/${server.players?.max || 0}\``,
                inline: true
            },
            {
                name: '📦 Protocol',
                value: `\`${server.protocol || 'Unknown'}\``,
                inline: true
            },
            {
                name: `${EMOJI.CLOCK} First Discovered`,
                value: server.firstSeen ? `<t:${Math.floor(server.firstSeen.getTime() / 1000)}:D>` : '`Unknown`',
                inline: true
            },
            {
                name: `${EMOJI.CLOCK} Last Seen`,
                value: server.lastSeen ? `<t:${Math.floor(server.lastSeen.getTime() / 1000)}:R>` : '`Unknown`',
                inline: true
            },
            {
                name: `${EMOJI.PLAYER} Unique Players Seen`,
                value: `\`${uniquePlayers.toLocaleString()}\``,
                inline: true
            },
            {
                name: `${emoji} Server MOTD`,
                value: server.motd ? `\`\`\`${server.motd}\`\`\`` : '`No description available`',
                inline: false
            }
        )
        .setFooter({ text: `Edition: ${server.edition} • ${server.hasFavicon ? 'Has Favicon ✅' : 'No Favicon ❌'}` })
        .setTimestamp();
    
    await interaction.editReply({ embeds: [embed] });
}

async function handleTop(interaction, options) {
    await interaction.deferReply();
    
    const metric = options.getString('metric');
    const edition = options.getString('edition') || 'all';
    const limit = Math.min(options.getInteger('limit') || 10, 25);
    
    const query = edition !== 'all' ? { edition } : {};
    let sort = {};
    let title = '';
    
    switch (metric) {
        case 'players':
            sort = { 'players.online': -1 };
            title = `${EMOJI.TROPHY} Top Servers by Players Online`;
            break;
        case 'capacity':
            sort = { 'players.max': -1 };
            title = `${EMOJI.TROPHY} Top Servers by Player Capacity`;
            break;
        case 'popular':
            // This requires aggregation with history
            const popularServers = await historyCollection.aggregate([
                { $group: { _id: '$serverId', sessions: { $sum: 1 } } },
                { $sort: { sessions: -1 } },
                { $limit: limit },
                {
                    $lookup: {
                        from: 'servers',
                        localField: '_id',
                        foreignField: '_id',
                        as: 'server'
                    }
                },
                { $unwind: '$server' },
                { $match: edition !== 'all' ? { 'server.edition': edition } : {} }
            ]).toArray();
            
            const embed = new EmbedBuilder()
                .setTitle(`${EMOJI.FIRE} Most Popular Servers (By Player Sessions)`)
                .setDescription(`Top ${limit} servers ranked by total player sessions${edition !== 'all' ? ` • ${edition === 'java' ? 'Java' : 'Bedrock'} Edition` : ''}`)
                .setColor(COLORS.GOLD)
                .setTimestamp();
            
            for (let i = 0; i < popularServers.length; i++) {
                const item = popularServers[i];
                const server = item.server;
                const rank = i + 1;
                const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `**${rank}.**`;
                const emoji = server.edition === 'java' ? EMOJI.JAVA : EMOJI.BEDROCK;
                
                embed.addFields({
                    name: `${medal} ${server.ip}:${server.port} ${emoji}`,
                    value: `**Sessions:** \`${item.sessions.toLocaleString()}\` • **Players:** \`${server.players?.online || 0}/${server.players?.max || 0}\`\n${server.motd ? server.motd.substring(0, 60) + (server.motd.length > 60 ? '...' : '') : '*No MOTD*'}`,
                    inline: false
                });
            }
            
            embed.setFooter({ text: `Showing ${popularServers.length} servers` });
            await interaction.editReply({ embeds: [embed] });
            return;
    }
    
    // For players and capacity metrics
    const servers = await serversCollection.find(query).sort(sort).limit(limit).toArray();
    
    const embed = new EmbedBuilder()
        .setTitle(title)
        .setDescription(`Top ${limit} servers${edition !== 'all' ? ` • ${edition === 'java' ? 'Java' : 'Bedrock'} Edition` : ''}`)
        .setColor(COLORS.GOLD)
        .setTimestamp();
    
    for (let i = 0; i < servers.length; i++) {
        const server = servers[i];
        const rank = i + 1;
        const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `**${rank}.**`;
        const emoji = server.edition === 'java' ? EMOJI.JAVA : EMOJI.BEDROCK;
        
        const value = metric === 'players' 
            ? `**Online:** \`${server.players?.online || 0}\` • **Max:** \`${server.players?.max || 0}\` • **Version:** \`${server.version || 'Unknown'}\``
            : `**Capacity:** \`${server.players?.max || 0}\` • **Online:** \`${server.players?.online || 0}\` • **Version:** \`${server.version || 'Unknown'}\``;
        
        embed.addFields({
            name: `${medal} ${server.ip}:${server.port} ${emoji}`,
            value: value + `\n${server.motd ? server.motd.substring(0, 60) + (server.motd.length > 60 ? '...' : '') : '*No MOTD*'}`,
            inline: false
        });
    }
    
    embed.setFooter({ text: `Showing ${servers.length} servers` });
    await interaction.editReply({ embeds: [embed] });
}

// Start bot
async function startBot() {
    await connectDB();
    await client.login(config.discord?.token || process.env.DISCORD_TOKEN);
}

startBot().catch(console.error);