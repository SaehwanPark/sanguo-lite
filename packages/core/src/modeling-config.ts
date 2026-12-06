/**
 * Centralized calibration constants for combat, operational logistics,
 * domestic economy, geopolitical balance of threat, reputation, and
 * controlled stochastic friction.
 */
export const MODELING_CONFIG = {
  combat: {
    lanchester: {
      /** Reference unit strength so changing alpha preserves baseline scale at 1,000 troops. */
      referenceTroops: 1_000,
      alpha: {
        /** Mountain/pass and fort/gate close-quarters melee restricts frontage. */
        narrowMelee: 0.55,
        /** Forest and river crossing melee restricts maneuver. */
        restrictedMelee: 0.65,
        /** Open plains melee allows broader frontage. */
        openMelee: 0.80,
        /** Ranged volleys concentrate fire across frontage. */
        ranged: 0.90,
      },
    },
    moraleCohesion: {
      normalThreshold: 40,
      shakenThreshold: 25,
      shakenMinEfficiency: 0.85,
      collapseFloorEfficiency: 0.55,
      collapseCurveWeight: 0.30,
      /** Extra incoming morale shock multiplier when unit is already collapsing (morale < 25). */
      collapseExtraMoraleDamageMultiplier: 1.25,
      /** Capture chance percentage-point bonus when losing unit's cohesion collapsed (morale < 25). */
      collapseCaptureBonus: 15,
    },
    envelopment: {
      flank: {
        damageBonus: 0.15,
        moraleShock: 5,
      },
      surround: {
        damageBonus: 0.25,
        moraleShock: 10,
        escapePenalty: 15,
      },
    },
    expeditionSupply: {
      /** Adjacent 1-hop march from supply origin has no excess hop penalty. */
      freeHops: 1,
      /** Maximum excess hops counted toward supply penalties (4 excess hops = -16% efficiency). */
      maxExcessHops: 4,
      /** Consecutive months of a stalled same-target expedition that contribute fatigue. */
      maxCarryoverMonths: 3,
      foodPenaltyPerExcessHop: 0.15,
      efficiencyPenaltyPerExcessHop: 0.04,
      maxEfficiencyPenalty: 0.16,
      carryoverMoralePenaltyPerMonth: 4,
      carryoverFoodPenaltyPerMonth: 0.10,
    },
    geopolitics: {
      /**
       * Initial P1 hypothesis strategic defense factors by battlefield archetype.
       * Applied identically in advisor march evaluation and UI risk previews; tactical combat
       * reuses terrain defense and Lanchester frontage without stacking hidden bonuses.
       * Final calibration is deferred to P5.
       */
      marchDefenseFactor: {
        plain: 1.0,
        mountain: 1.28,
        crossing: 1.15,
        fortress: 1.03,
      },
      /**
       * River crossing tactical exposure modifiers (active under battlefieldRulesVersion >= 2).
       * Crossing formations on river tiles lose land-stream cover and take heightened ranged/fire damage.
       */
      crossing: {
        riverDefenseMultiplier: 1.0,
        riverRangedVulnerability: 1.18,
        riverFireMultiplier: 1.20,
      },
    },
  },
  economy: {
    /** Concave diminishing-returns exponent for domestic investments (0..100). */
    diminishingReturnsGamma: 0.65,
    citySpecialization: {
      /** Initial v4 hypothesis: a city's monthly specialization adjusts matching advisor action scores. */
      actionPriorityMultiplier: 1.015,
    },
    agriculture: {
      /** Food produced per agriculture point before supply, administration, and harvest losses. */
      foodPerAgriculturePoint: 6,
      /** Initial v2 hypothesis: a localized monthly harvest disruption affects one city in five. */
      monthlyDisasterChance: 0.2,
      /** Fraction of a city's monthly harvest lost when a disruption occurs without irrigation. */
      disasterFoodLossRate: 0.25,
      /** Irrigation can prevent up to this share of a localized harvest loss. */
      maxIrrigationDisasterMitigation: 0.8,
    },
    trade: {
      /** Initial v3 hypothesis: each active cross-border city road earns a share of its smaller market. */
      commerceGoldPercent: 40,
      /** Count only the strongest supplied roads between a bilateral trading pair. */
      maxRoutesPerFactionPair: 2,
      /** Each faction receives full value for its first monthly trade income band. */
      fullValueMonthlyGold: 240,
      /** The next band is discounted before the broader market receives a lower marginal return. */
      reducedValueMonthlyGold: 240,
      reducedValueRatePercent: 50,
      surplusValueRatePercent: 25,
      maxMonthlyGold: 600,
      /** Monthly gold delta used to adjust advisor diplomacy scores. */
      advisorGoldPerScorePoint: 40,
      advisorMaxScoreAdjustment: 8,
    },
    recruitment: {
      /** Morale burden per recruitment action scaled by recruit count. */
      minMoraleCost: 3,
      maxMoraleCost: 6,
      /** Troop count at which maximum recruitment morale burden is reached. */
      maxScaleTroops: 5_000,
    },
    occupation: {
      /** Captured cities begin with this much less morale, capped to make the first months costly. */
      captureMoraleLoss: 30,
      captureMoraleCeiling: 45,
      /** Low local morale reduces administrative and recruitment efficiency until recovered. */
      fullEfficiencyMorale: 70,
      minAdministrativeEfficiency: 0.65,
      maxRecruitmentCostMultiplier: 1.5,
      /** One paid action recovers morale without adding a second recruitment morale penalty. */
      stabilizationPriorityMorale: 55,
      stabilizationCost: 100,
      stabilizationMoraleGain: 15,
      unrestMoraleThreshold: 20,
    },
    standingArmyMaintenance: {
      garrisonMultiplier: 1.0,
      expeditionMultiplier: 1.5,
      maxTotalMultiplier: 2.2,
    },
    supplyEconomy: {
      suppliedCityStorage: 10_000,
      isolatedCityStorage: 3_000,
      garrisonMultiplier: 2.05,
      emergencyGarrisonCap: 21_000,
      emergencyRecruitScoreBonus: 80,
      emergencyPressureRatio: 1.25,
      emergencyCityCount: 3,
      normalAiGarrisonCap: 11_500,
    },
    lossOfStrengthGradient: {
      freeHops: 2,
      penaltyPerExcessHop: 0.05,
      minEfficiency: 0.75,
      mitigatedPenaltyPerExcessHop: 0.025,
      mitigatedMinEfficiency: 0.85,
    },
  },
  diplomacy: {
    balanceOfThreat: {
      weights: {
        power: 0.30,
        proximity: 0.25,
        offense: 0.20,
        intent: 0.25,
      },
      proximityScores: {
        adjacent: 1.0,
        twoHops: 0.5,
        distant: 0.15,
      },
      hegemonThreshold: 65,
      antiHegemonAllianceBonus: 20,
      hegemonAlliancePenalty: -20,
    },
    coercion: {
      /** Initial hypothesis band: stronger factions may issue a demand only within this relative-power range. */
      minimumPowerRatio: 2.5,
      maximumPowerRatio: 4,
      powerWeights: { troops: 0.35, economy: 0.25, cities: 0.25, supply: 0.15 },
      tributeGold: 200,
      offerExpiresAfterMonths: 2,
      agreementDurationMonths: 6,
      pairCooldownMonths: 6,
      aiAcceptanceThreshold: 50,
      aiPriorityBase: 44,
      aiPriorityPerAcceptancePoint: 0.42,
      acceptance: {
        baseScore: 38,
        powerRatioBonusPerPoint: 12,
        isolationBonus: 14,
        externalAlliancePenalty: 18,
        acceptedSupportPenalty: 18,
        proposerReputationPerPoint: 0.25,
        preferenceScores: { expansion: -18, statusQuo: 8, legitimacy: 6, opportunism: 8 },
      },
    },
    annexation: {
      /** Candidate threshold is a starting hypothesis, not an automatic acceptance rule. */
      minimumPowerRatio: 5,
      offerExpiresAfterMonths: 2,
      pairCooldownMonths: 6,
      aiAcceptanceThreshold: 66,
      aiPriorityBase: 42,
      aiPriorityPerAcceptancePoint: 0.45,
      aggressionOnSuccess: 1,
      acceptance: {
        baseScore: 30,
        powerRatioBonusPerPoint: 4,
        isolationBonus: 14,
        externalAlliancePenalty: 18,
        acceptedSupportPenalty: 16,
        safeRelationshipBonus: 8,
        hostileRelationshipPenalty: 18,
        retainedGeneralsBonus: 12,
        proposerReputationPerPoint: 0.35,
        preferenceScores: { expansion: -16, statusQuo: -4, legitimacy: 10, opportunism: 12 },
      },
    },
    reputation: {
      min: 0,
      max: 100,
      neutral: 60,
      deltas: {
        allianceMaintainedQuarterly: 2,
        prisonerReleased: 3,
        prisonerExecuted: -5,
        rulerExecuted: -10,
        betrayal: -25,
      },
      quarterlyRegressionStep: 1,
      diplomacySuccessPerPoint: 0.4,
      lowReputationIntentThreshold: 40,
    },
    preferences: {
      /** Soft preference scores applied only after candidate legality has been established. */
      scoreByPreference: {
        expansion: { hostility: 8, breakAlliance: 3, alliance: -3, truce: -2 },
        statusQuo: { hostility: -9, breakAlliance: -7, alliance: 5, truce: 6 },
        legitimacy: { hostility: -5, breakAlliance: -6, alliance: 5, truce: 4 },
        opportunism: { hostility: 1, breakAlliance: 0, alliance: 1, truce: 0 },
      },
      maxScoreAdjustment: 12,
      /** Opportunists more strongly consider hostile openings when their army is larger. */
      opportunityStrengthRatioPerPoint: 6,
      maxOpportunityStrengthBonus: 6,
      /** A legitimacy preference favors treaty partners with a stronger reputation. */
      partnerReputationDivisor: 15,
      maxPartnerReputationBonus: 3,
    },
  },
  friction: {
    baseHalfWidth: 0.18,
    trainingReduction: 0.12,
    minHalfWidth: 0.06,
    maxHalfWidth: 0.22,
    instabilityExtraHalfWidth: 0.05,
    boundedRationality: {
      /** Score gap (0..100 normalized) above which the top choice is deterministic. */
      decisiveScoreGap: 12,
      maxCandidates: 3,
      temperatures: {
        easy: 8.0,
        normal: 3.5,
        hard: 1.5,
      },
      advisorTemperatureMin: 2.0,
      advisorTemperatureMax: 4.5,
    },
  },
} as const;
