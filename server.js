const express = require('express');
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');

const app = express();
const PORT = 3001;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const DB_PATH = path.join(__dirname, 'data', 'irrigation.db');

let db = null;

async function initDB() {
    const SQL = await initSqlJs();
    const dataDir = path.join(__dirname, 'data');
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
    if (fs.existsSync(DB_PATH)) {
        const buf = fs.readFileSync(DB_PATH);
        db = new SQL.Database(buf);
    } else {
        db = new SQL.Database();
    }
    db.run(`
        CREATE TABLE IF NOT EXISTS snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            capacity REAL NOT NULL,
            frequency REAL NOT NULL,
            swing_angle REAL NOT NULL,
            water_lifted REAL NOT NULL,
            labor_intensity REAL NOT NULL,
            efficiency REAL NOT NULL,
            duration REAL NOT NULL,
            total_water REAL DEFAULT 0,
            fatigue REAL DEFAULT 0,
            actual_frequency REAL,
            angle_efficiency REAL,
            effective_capacity REAL,
            lift_height REAL,
            landing_efficiency REAL,
            field_water REAL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    try { db.run(`ALTER TABLE snapshots ADD COLUMN total_water REAL DEFAULT 0`); } catch(e) {}
    try { db.run(`ALTER TABLE snapshots ADD COLUMN fatigue REAL DEFAULT 0`); } catch(e) {}
    try { db.run(`ALTER TABLE snapshots ADD COLUMN actual_frequency REAL`); } catch(e) {}
    try { db.run(`ALTER TABLE snapshots ADD COLUMN angle_efficiency REAL`); } catch(e) {}
    try { db.run(`ALTER TABLE snapshots ADD COLUMN effective_capacity REAL`); } catch(e) {}
    try { db.run(`ALTER TABLE snapshots ADD COLUMN lift_height REAL`); } catch(e) {}
    try { db.run(`ALTER TABLE snapshots ADD COLUMN landing_efficiency REAL`); } catch(e) {}
    try { db.run(`ALTER TABLE snapshots ADD COLUMN field_water REAL`); } catch(e) {}
    db.run(`
        CREATE TABLE IF NOT EXISTS parameters (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            capacity REAL NOT NULL,
            frequency REAL NOT NULL,
            swing_angle REAL NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS irrigation_tools (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool_name TEXT NOT NULL,
            tool_code TEXT NOT NULL,
            tool_type TEXT NOT NULL,
            description TEXT,
            base_efficiency REAL NOT NULL,
            labor_intensity REAL NOT NULL,
            typical_capacity REAL,
            typical_height REAL,
            operators INTEGER DEFAULT 1,
            historical_period TEXT,
            is_enabled INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS efficiency_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tool_id INTEGER,
            parameter_id INTEGER,
            angle REAL NOT NULL,
            water_lifted REAL NOT NULL,
            efficiency REAL NOT NULL,
            labor_intensity REAL NOT NULL,
            recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (tool_id) REFERENCES irrigation_tools(id),
            FOREIGN KEY (parameter_id) REFERENCES parameters(id)
        )
    `);

    const tools = db.exec('SELECT COUNT(*) as cnt FROM irrigation_tools');
    if (tools.length === 0 || tools[0].values[0][0] === 0) {
        const defaultTools = [
            { name: '戽斗', code: 'hudou', type: 'swing', desc: '两人对拉绳索，利用摆动惯性舀水抛洒', baseEff: 0.85, labor: 180, capacity: 5, height: 1.5, operators: 2, period: '春秋时期' },
            { name: '翻车', code: 'fanche', type: 'chain', desc: '龙骨水车，利用链轮传动原理提水', baseEff: 0.92, labor: 120, capacity: 8, height: 2.5, operators: 1, period: '东汉' },
            { name: '筒车', code: 'tongche', type: 'water_wheel', desc: '水力驱动，自动提水灌溉', baseEff: 0.95, labor: 20, capacity: 15, height: 3.0, operators: 0, period: '唐朝' },
            { name: '桔槔', code: 'jiegang', type: 'lever', desc: '利用杠杆原理提水', baseEff: 0.75, labor: 150, capacity: 2, height: 2.0, operators: 1, period: '商代' },
            { name: '辘轳', code: 'lulu', type: 'winch', desc: '利用滑轮和绞盘提水', baseEff: 0.7, labor: 100, capacity: 3, height: 5.0, operators: 1, period: '周朝' }
        ];

        defaultTools.forEach(t => {
            db.run(
                `INSERT INTO irrigation_tools (tool_name, tool_code, tool_type, description, base_efficiency, labor_intensity, typical_capacity, typical_height, operators, historical_period)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [t.name, t.code, t.type, t.desc, t.baseEff, t.labor, t.capacity, t.height, t.operators, t.period]
            );
        });
    }

    saveDB();
}

function saveDB() {
    const data = db.export();
    const buf = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buf);
}

app.post('/api/snapshots', (req, res) => {
    const { capacity, frequency, swing_angle, water_lifted, labor_intensity, efficiency, duration, total_water, fatigue, actual_frequency, angle_efficiency, effective_capacity, lift_height, landing_efficiency, field_water } = req.body;
    try {
        db.run(
            `INSERT INTO snapshots (capacity, frequency, swing_angle, water_lifted, labor_intensity, efficiency, duration, total_water, fatigue, actual_frequency, angle_efficiency, effective_capacity, lift_height, landing_efficiency, field_water)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [capacity, frequency, swing_angle, water_lifted, labor_intensity, efficiency, duration, total_water || 0, fatigue || 0, actual_frequency, angle_efficiency, effective_capacity, lift_height, landing_efficiency || 0, field_water || 0]
        );
        saveDB();
        res.json({ success: true, message: '快照已保存' });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.get('/api/snapshots', (req, res) => {
    const limit = parseInt(req.query.limit) || 20;
    try {
        const result = db.exec(`SELECT * FROM snapshots ORDER BY id DESC LIMIT ?`, [limit]);
        if (result.length === 0) {
            res.json([]);
            return;
        }
        const cols = result[0].columns;
        const rows = result[0].values.map(row => {
            const obj = {};
            cols.forEach((c, i) => obj[c] = row[i]);
            return obj;
        });
        res.json(rows);
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.delete('/api/snapshots/:id', (req, res) => {
    try {
        db.run(`DELETE FROM snapshots WHERE id = ?`, [req.params.id]);
        saveDB();
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.post('/api/parameters', (req, res) => {
    const { capacity, frequency, swing_angle } = req.body;
    try {
        db.run(
            `INSERT INTO parameters (capacity, frequency, swing_angle) VALUES (?, ?, ?)`,
            [capacity, frequency, swing_angle]
        );
        saveDB();
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.get('/api/parameters/latest', (req, res) => {
    try {
        const result = db.exec(`SELECT * FROM parameters ORDER BY id DESC LIMIT 1`);
        if (result.length === 0 || result[0].values.length === 0) {
            res.json(null);
            return;
        }
        const cols = result[0].columns;
        const row = result[0].values[0];
        const obj = {};
        cols.forEach((c, i) => obj[c] = row[i]);
        res.json(obj);
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.get('/api/tools', (req, res) => {
    try {
        const result = db.exec(`SELECT * FROM irrigation_tools WHERE is_enabled = 1 ORDER BY id`);
        if (result.length === 0) {
            res.json([]);
            return;
        }
        const cols = result[0].columns;
        const rows = result[0].values.map(row => {
            const obj = {};
            cols.forEach((c, i) => obj[c] = row[i]);
            return obj;
        });
        res.json(rows);
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.get('/api/efficiency/curve', (req, res) => {
    try {
        const capacity = parseFloat(req.query.capacity) || 5;
        const frequency = parseFloat(req.query.frequency) || 30;
        const minAngle = parseFloat(req.query.minAngle) || 30;
        const maxAngle = parseFloat(req.query.maxAngle) || 110;
        const steps = parseInt(req.query.steps) || 20;

        const curveData = [];
        const angleStep = (maxAngle - minAngle) / steps;

        for (let angle = minAngle; angle <= maxAngle; angle += angleStep) {
            const angleRad = angle * Math.PI / 180;
            const deviation = (angle - 55) / 55;
            const angleEfficiency = Math.max(0.15, Math.exp(-2.2 * deviation * deviation));

            let scoopFactor = 1.0;
            if (angle <= 30) scoopFactor = 0.3 + 0.7 * (angle / 30);
            else if (angle >= 100) scoopFactor = 0.4 * Math.exp(-(angle - 100) / 30);

            const spillFactor = 0.75 * angleEfficiency * scoopFactor;
            const effectiveCapacity = capacity * spillFactor;

            const period = 60 / frequency;
            const omega = 2 * Math.PI / period;
            const ropeLen = 2.0;
            const maxLinearV = omega * ropeLen;
            const launchAngle = Math.min(Math.PI / 3, angleRad * 0.35 + Math.PI / 8);
            const launchV = maxLinearV * 0.85 * Math.sin(angleRad / 2 + Math.PI / 6);
            const liftHeight = Math.max(0.1, (launchV * launchV * Math.sin(launchAngle) * Math.sin(launchAngle)) / 19.6);
            const horizontalDist = (launchV * launchV * Math.sin(2 * launchAngle)) / 9.8;

            const reachScore = Math.min(1, horizontalDist / 2.0);
            const heightScore = Math.min(1, liftHeight / 1.5);
            const anglePenalty = angle > 90 ? (angle - 90) / 60 : 0;
            const landingEfficiency = Math.max(0.2, Math.min(0.95, 0.4 + (reachScore * 0.4 + heightScore * 0.6) * (1 - anglePenalty * 0.3) * 0.55));

            const fieldWater = effectiveCapacity * landingEfficiency;
            const waterLifted = fieldWater * frequency;

            const g = 9.8;
            const arcLen = 2 * angleRad * ropeLen;
            const ropeForce = capacity * 1.0 * g * (1 + omega * omega * ropeLen / g);
            const workPerCycle = ropeForce * arcLen * 0.4;
            const laborIntensity = workPerCycle * frequency * (0.239 / 1000) * 2 * 60;
            const efficiency = laborIntensity > 0 ? waterLifted / laborIntensity : 0;

            curveData.push({
                angle: Math.round(angle * 10) / 10,
                angleEfficiency: Math.round(angleEfficiency * 1000) / 1000,
                landingEfficiency: Math.round(landingEfficiency * 1000) / 1000,
                effectiveCapacity: Math.round(effectiveCapacity * 100) / 100,
                fieldWater: Math.round(fieldWater * 100) / 100,
                waterLifted: Math.round(waterLifted * 10) / 10,
                liftHeight: Math.round(liftHeight * 100) / 100,
                laborIntensity: Math.round(laborIntensity * 10) / 10,
                efficiency: Math.round(efficiency * 100) / 100
            });
        }

        res.json({
            capacity,
            frequency,
            minAngle,
            maxAngle,
            data: curveData
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.get('/api/tools/compare', (req, res) => {
    try {
        const capacity = parseFloat(req.query.capacity) || 5;
        const frequency = parseFloat(req.query.frequency) || 30;
        const angle = parseFloat(req.query.angle) || 55;

        const result = db.exec(`SELECT * FROM irrigation_tools WHERE is_enabled = 1 ORDER BY id`);
        if (result.length === 0) {
            res.json([]);
            return;
        }
        const cols = result[0].columns;
        const tools = result[0].values.map(row => {
            const obj = {};
            cols.forEach((c, i) => obj[c] = row[i]);
            return obj;
        });

        const comparison = tools.map(tool => {
            const baseMultiplier = tool.base_efficiency;
            const laborRatio = tool.labor_intensity / 180;

            const angleRad = angle * Math.PI / 180;
            const deviation = (angle - 55) / 55;
            const angleEfficiency = Math.max(0.15, Math.exp(-2.2 * deviation * deviation));

            let scoopFactor = 1.0;
            if (angle <= 30) scoopFactor = 0.3 + 0.7 * (angle / 30);
            else if (angle >= 100) scoopFactor = 0.4 * Math.exp(-(angle - 100) / 30);

            const effectiveCapacity = (tool.typical_capacity || capacity) * baseMultiplier * angleEfficiency * scoopFactor;
            const adjustedFreq = tool.operators > 0 ? frequency * (2 / Math.max(1, tool.operators)) : frequency * 3;
            const waterLifted = effectiveCapacity * adjustedFreq * baseMultiplier;
            const laborIntensity = tool.labor_intensity * (tool.operators > 0 ? tool.operators : 0.2);
            const efficiency = laborIntensity > 0 ? waterLifted / laborIntensity : 999;

            return {
                ...tool,
                adjustedCapacity: Math.round(effectiveCapacity * 100) / 100,
                waterLifted: Math.round(waterLifted * 10) / 10,
                adjustedFrequency: Math.round(adjustedFreq * 10) / 10,
                laborIntensity: Math.round(laborIntensity * 10) / 10,
                efficiency: Math.round(efficiency * 100) / 100,
                laborRating: laborIntensity < 50 ? '轻松' : laborIntensity < 120 ? '中等' : '繁重',
                efficiencyRating: efficiency > 2 ? '优秀' : efficiency > 1 ? '良好' : '一般'
            };
        });

        comparison.sort((a, b) => b.efficiency - a.efficiency);
        res.json(comparison);
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.get('/api/efficiency/trend', (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 50;
        const result = db.exec(`SELECT * FROM snapshots ORDER BY id DESC LIMIT ?`, [limit]);
        if (result.length === 0) {
            res.json({ labels: [], datasets: [] });
            return;
        }
        const cols = result[0].columns;
        const rows = result[0].values.map(row => {
            const obj = {};
            cols.forEach((c, i) => obj[c] = row[i]);
            return obj;
        }).reverse();

        const labels = rows.map((_, i) => `#${i + 1}`);

        res.json({
            labels,
            waterLifted: rows.map(r => r.water_lifted || 0),
            efficiency: rows.map(r => r.efficiency || 0),
            laborIntensity: rows.map(r => r.labor_intensity || 0),
            angleEfficiency: rows.map(r => r.angle_efficiency || 0),
            totalWater: rows.map(r => r.total_water || 0),
            rawData: rows
        });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

app.post('/api/efficiency/record', (req, res) => {
    const { tool_id, parameter_id, angle, water_lifted, efficiency, labor_intensity } = req.body;
    try {
        db.run(
            `INSERT INTO efficiency_records (tool_id, parameter_id, angle, water_lifted, efficiency, labor_intensity)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [tool_id || 1, parameter_id || null, angle, water_lifted, efficiency, labor_intensity]
        );
        saveDB();
        res.json({ success: true, message: '效率记录已保存' });
    } catch (e) {
        res.status(500).json({ success: false, message: e.message });
    }
});

initDB().then(() => {
    app.listen(PORT, () => {
        console.log(`戽斗灌溉模拟服务器运行于 http://localhost:${PORT}`);
    });
}).catch(err => {
    console.error('数据库初始化失败:', err);
    process.exit(1);
});
