/**
 * 古代灌溉框架 - Ancient Irrigation Framework
 * 
 * 统一封装古代灌溉工具的物理计算模型，采用流水线架构：
 * 
 * 输入参数 → 疲劳衰减 → 流体舀水 → 抛射扬水 → 落点效率 → 劳动强度 → 输出
 * 
 * 子模型：
 * - IrrigationSubModel: 所有子模型的基类，定义统一接口
 * - FluidModel:         舀水容量、泼洒损失、角度效率（钟形曲线）
 * - ProjectileModel:    抛射速度、角度、扬水高度、落点位置
 * - FatigueModel:       人员疲劳、频率衰减、劳动强度感知恢复
 * - LaborModel:         绳索拉力、做功、劳动强度
 * 
 * 主模型：
 * - HudouModel: 统一管道，整合子模型，计算落点效率和实际到田水量
 */

const AncientIrrigationFramework = (function() {

    const G = 9.8;
    const WATER_DENSITY = 1.0;
    const JOULE_TO_KCAL = 0.239 / 1000;

    class IrrigationSubModel {
        constructor() {}
        reset() {}
        getStateSnapshot() { return {}; }
    }

    class FluidModel extends IrrigationSubModel {
        constructor() {
            super();
            this.OPTIMAL_ANGLE = 55;
            this.BASE_SPILL_FACTOR = 0.75;
        }

        calculateAngleEfficiency(angleDeg) {
            var deviation = (angleDeg - this.OPTIMAL_ANGLE) / this.OPTIMAL_ANGLE;
            return Math.max(0.15, Math.exp(-2.2 * deviation * deviation));
        }

        calculateScoopFactor(angleDeg) {
            if (angleDeg <= 30) return 0.3 + 0.7 * (angleDeg / 30);
            if (angleDeg >= 100) return 0.4 * Math.exp(-(angleDeg - 100) / 30);
            return 1.0;
        }

        calculate(capacity, angleDeg) {
            var angleEfficiency = this.calculateAngleEfficiency(angleDeg);
            var scoopFactor = this.calculateScoopFactor(angleDeg);
            var spillFactor = this.BASE_SPILL_FACTOR * angleEfficiency * scoopFactor;
            var effectiveCapacity = capacity * spillFactor;

            return {
                angleEfficiency: angleEfficiency,
                scoopFactor: scoopFactor,
                spillFactor: spillFactor,
                effectiveCapacity: effectiveCapacity,
                baseCapacity: capacity,
                spilledWater: capacity * (1 - spillFactor)
            };
        }

        getAngleWaterCurve(angleDeg) {
            var angleRad = angleDeg * Math.PI / 180;
            var immersionDepth = Math.max(0, Math.sin(angleRad - Math.PI / 2) * 0.5 + 0.5);
            return Math.min(1, immersionDepth * 1.2);
        }
    }

    class ProjectileModel extends IrrigationSubModel {
        constructor() {
            super();
            this.ROPE_LENGTH = 2.0;
            this.LAUNCH_EFFICIENCY = 0.85;
        }

        calculate(actualFreq, angleDeg) {
            var angleRad = angleDeg * Math.PI / 180;
            var period = 60 / actualFreq;
            var omega = 2 * Math.PI / period;

            var maxLinearV = omega * this.ROPE_LENGTH;
            var launchAngle = Math.min(Math.PI / 3, angleRad * 0.35 + Math.PI / 8);
            var launchV = maxLinearV * this.LAUNCH_EFFICIENCY * Math.sin(angleRad / 2 + Math.PI / 6);

            var liftHeight = Math.max(0.1,
                (launchV * launchV * Math.sin(launchAngle) * Math.sin(launchAngle)) / (2 * G)
            );
            var horizontalDist = (launchV * launchV * Math.sin(2 * launchAngle)) / G;

            return {
                launchAngle: launchAngle,
                launchVelocity: launchV,
                maxLinearVelocity: maxLinearV,
                liftHeight: liftHeight,
                horizontalDistance: horizontalDist,
                swingRadius: this.ROPE_LENGTH * Math.sin(angleRad / 2),
                omega: omega,
                period: period
            };
        }

        calculateLandingEfficiency(liftHeight, horizontalDist, angleDeg) {
            var reachScore = Math.min(1, horizontalDist / 2.0);
            var heightScore = Math.min(1, liftHeight / 1.5);
            var anglePenalty = angleDeg > 90 ? (angleDeg - 90) / 60 : 0;
            var efficiency = (reachScore * 0.4 + heightScore * 0.6) * (1 - anglePenalty * 0.3);
            return Math.max(0.2, Math.min(0.95, 0.4 + efficiency * 0.55));
        }

        calculateTrajectory(launchV, launchAngle, time) {
            return {
                x: launchV * Math.cos(launchAngle) * time,
                y: launchV * Math.sin(launchAngle) * time - 0.5 * G * time * time
            };
        }
    }

    class FatigueModel extends IrrigationSubModel {
        constructor() {
            super();
            this.FATIGUE_RATE = 0.06;
            this.RECOVERY_RATE = 0.15;
            this.MAX_FATIGUE = 0.85;
            this.FREQ_DECAY_FACTOR = 0.6;
            this.fatigueLevel = 0;
        }

        update(dt, isRunning, laborIntensity) {
            if (isRunning) {
                var intensityFactor = 1 + (laborIntensity || 0) * 0.0005;
                this.fatigueLevel = Math.min(
                    this.MAX_FATIGUE,
                    this.fatigueLevel + dt * this.FATIGUE_RATE * intensityFactor
                );
            } else {
                this.fatigueLevel = Math.max(0, this.fatigueLevel - dt * this.RECOVERY_RATE);
            }
            return this.fatigueLevel;
        }

        getActualFrequency(baseFreq) {
            return baseFreq * (1 - this.fatigueLevel * this.FREQ_DECAY_FACTOR);
        }

        getFatigueLevel() {
            return this.fatigueLevel;
        }

        reset() {
            this.fatigueLevel = 0;
        }

        reduceFatigue(amount) {
            this.fatigueLevel = Math.max(0, this.fatigueLevel - amount);
        }
    }

    class LaborModel extends IrrigationSubModel {
        constructor() {
            super();
            this.ROPE_LENGTH = 2.0;
            this.WORK_EFFICIENCY = 0.4;
            this.PERSON_COUNT = 2;
        }

        calculate(capacity, omega, angleRad, actualFreq) {
            var ropeForce = capacity * WATER_DENSITY * G * (1 + omega * omega * this.ROPE_LENGTH / G);
            var arcLen = 2 * angleRad * this.ROPE_LENGTH;
            var workPerCycle = ropeForce * arcLen * this.WORK_EFFICIENCY;
            var cyclesPerMin = actualFreq;
            var laborCalPerMin = workPerCycle * cyclesPerMin * JOULE_TO_KCAL * this.PERSON_COUNT * 60;

            return {
                ropeForce: ropeForce,
                arcLength: arcLen,
                workPerCycle: workPerCycle,
                laborIntensity: laborCalPerMin
            };
        }
    }

    class HudouModel extends IrrigationSubModel {
        constructor(config) {
            super();
            config = config || {};
            this.params = {
                capacity: config.capacity || 5,
                baseFrequency: config.baseFrequency || 30,
                swingAngle: config.swingAngle || 70
            };

            this.fluid = new FluidModel();
            this.projectile = new ProjectileModel();
            this.fatigue = new FatigueModel();
            this.labor = new LaborModel();

            this.state = {
                totalWater: 0,
                simTime: 0,
                cumulativeWork: 0,
                cycleCount: 0
            };
        }

        setParams(params) {
            this.params = Object.assign({}, this.params, params);
        }

        getParams() {
            return Object.assign({}, this.params);
        }

        calculate() {
            var p = this.params;
            var angleRad = p.swingAngle * Math.PI / 180;

            var actualFreq = this.fatigue.getActualFrequency(p.baseFrequency);

            var fluidResult = this.fluid.calculate(p.capacity, p.swingAngle);
            var projectileResult = this.projectile.calculate(actualFreq, p.swingAngle);
            var laborResult = this.labor.calculate(p.capacity, projectileResult.omega, angleRad, actualFreq);

            var landingEfficiency = this.projectile.calculateLandingEfficiency(
                projectileResult.liftHeight,
                projectileResult.horizontalDistance,
                p.swingAngle
            );

            var fieldWater = fluidResult.effectiveCapacity * landingEfficiency;
            var waterLifted = fieldWater * actualFreq;
            var efficiency = laborResult.laborIntensity > 0 ? waterLifted / laborResult.laborIntensity : 0;

            return {
                waterLifted: Math.round(waterLifted * 10) / 10,
                laborIntensity: Math.round(laborResult.laborIntensity * 10) / 10,
                efficiency: Math.round(efficiency * 100) / 100,
                actualFreq: Math.round(actualFreq * 10) / 10,
                angleEfficiency: Math.round(fluidResult.angleEfficiency * 100) / 100,
                liftHeight: Math.round(projectileResult.liftHeight * 100) / 100,
                launchVelocity: Math.round(projectileResult.launchVelocity * 100) / 100,
                period: projectileResult.period,
                workPerCycle: laborResult.workPerCycle,
                effectiveCapacity: Math.round(fluidResult.effectiveCapacity * 10) / 10,
                spillFactor: Math.round(fluidResult.spillFactor * 100) / 100,
                landingEfficiency: Math.round(landingEfficiency * 100) / 100,
                fieldWater: Math.round(fieldWater * 10) / 10,
                fluid: fluidResult,
                projectile: projectileResult,
                labor: laborResult
            };
        }

        update(dt, isRunning) {
            var result = this.calculate();

            if (isRunning) {
                this.state.simTime += dt;
                this.state.totalWater += result.waterLifted / 60 * dt;
                this.state.cumulativeWork += result.workPerCycle * result.actualFreq / 60 * dt;
                this.state.cycleCount += result.actualFreq / 60 * dt;
            }

            this.fatigue.update(dt, isRunning, result.laborIntensity);

            return result;
        }

        getState() {
            return {
                totalWater: Math.round(this.state.totalWater * 10) / 10,
                simTime: Math.round(this.state.simTime),
                cumulativeWork: Math.round(this.state.cumulativeWork),
                fatigueLevel: Math.round(this.fatigue.getFatigueLevel() * 100) / 100,
                cycleCount: Math.round(this.state.cycleCount)
            };
        }

        reset() {
            this.state.totalWater = 0;
            this.state.simTime = 0;
            this.state.cumulativeWork = 0;
            this.state.cycleCount = 0;
            this.fatigue.reset();
        }

        reduceFatigue(amount) {
            this.fatigue.reduceFatigue(amount);
        }

        getScoopWaterFill(phase) {
            return this.fluid.getAngleWaterCurve(this.params.swingAngle) *
                   Math.max(0, Math.sin(phase * Math.PI));
        }

        getSnapshotData() {
            var result = this.calculate();
            var state = this.getState();
            return {
                capacity: this.params.capacity,
                frequency: this.params.baseFrequency,
                swing_angle: this.params.swingAngle,
                water_lifted: result.waterLifted,
                labor_intensity: result.laborIntensity,
                efficiency: result.efficiency,
                duration: state.simTime,
                total_water: state.totalWater,
                fatigue: state.fatigueLevel,
                actual_frequency: result.actualFreq,
                angle_efficiency: result.angleEfficiency,
                effective_capacity: result.effectiveCapacity,
                lift_height: result.liftHeight,
                landing_efficiency: result.landingEfficiency,
                field_water: result.fieldWater
            };
        }
    }

    return {
        HudouModel: HudouModel,
        FluidModel: FluidModel,
        ProjectileModel: ProjectileModel,
        FatigueModel: FatigueModel,
        LaborModel: LaborModel,
        IrrigationSubModel: IrrigationSubModel,
        Constants: {
            G: G,
            WATER_DENSITY: WATER_DENSITY,
            JOULE_TO_KCAL: JOULE_TO_KCAL
        }
    };

})();
