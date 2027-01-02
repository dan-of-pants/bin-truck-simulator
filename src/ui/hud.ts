import * as THREE from 'three';
import type {
  ArmBeamMode,
  DepotModalData,
  GameHudState,
  GraphicsQuality,
  HopperManifest,
  MinimapState,
  NeighborhoodId,
  OutfitId,
  SaveProgressData,
  ShiftObjective,
  ShiftSummaryData,
  SpeechBubbleSource,
  TipDumpModalData,
  UpgradeId,
  UpgradeShopModalData,
  WorldPopupSource,
} from '../types';
import {
  NEIGHBORHOOD_CATALOG,
  OUTFIT_CATALOG,
  UPGRADE_CATALOG,
  getOutfitDefinition,
  getUpgradeRequirementLock,
  type OutfitDefinition,
} from '../game/progression';

export interface WardrobeModalData {
  bankCash: number;
  ownedOutfits: OutfitId[];
  equippedOutfit: OutfitId;
  roomLabel: string;
}

export interface HudCallbacks {
  onToggleMute?: () => void;
  onTogglePause?: () => void;
  onToggleArmRangeCircles?: () => void;
  onToggleBloodAndGore?: () => void;
  onCycleGraphicsQuality?: () => void;
  onToggleFpsCounter?: () => void;
  onDepotRepair?: () => void;
  onDepotClose?: () => void;
  onDepotEndShift?: () => void;
  onSelectOutfit?: (outfitId: OutfitId) => void;
  onCloseWardrobe?: () => void;
  onReturnToMainMenu?: () => void;
  onContinueShift?: () => void;
  onRestartShift?: () => void;
  onCycleTimeOfDay?: () => void;
  onToggleBloom?: () => void;
  onTipContinueShift?: () => void;
  onTipEndShift?: () => void;
  onBuyUpgrade?: (upgradeId: UpgradeId) => void;
  onSelectNeighborhood?: (id: NeighborhoodId) => void;
  onSaveProgress?: () => void;
  onResetSave?: () => void;
  onStartNextShift?: () => void;
  onSetWaypoint?: (pos: { x: number; z: number } | null) => void;
}

interface OutfitCardRefs {
  cardEl: HTMLDivElement;
  statusEl: HTMLSpanElement;
  actionBtn: HTMLButtonElement;
}

interface BubbleDomEntry {
  wrapper: HTMLDivElement;
  bubble: HTMLDivElement;
  textEl: HTMLSpanElement;
  mood: SpeechBubbleSource['mood'];
  text: string;
}

interface PopupDomEntry {
  wrapper: HTMLDivElement;
  textEl: HTMLSpanElement;
  color: WorldPopupSource['color'];
  text: string;
}

const STYLE_ELEMENT_ID = 'bts-hud-styles';
const MAX_VISIBLE_TOASTS = 5;

function getMenaceTitle(menace: number): string {
  if (menace < 20) return 'Model Citizen';
  if (menace < 40) return 'Kerb Nuisance';
  if (menace < 60) return 'Bin Bandit';
  if (menace < 80) return 'Council Nightmare';
  return 'Suburban Menace';
}

function formatMoney(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

function getComboSpiceLabel(comboCount: number): string {
  if (comboCount >= 8) return 'PURE MENACE!';
  if (comboCount >= 5) return 'UNHINGED!';
  if (comboCount >= 3) return 'SPICY!';
  return '';
}

function formatPauseGraphicsLabel(quality: GraphicsQuality): string {
  return quality === 'high' ? '🖥 Graphics: HIGH' : '🖥 Graphics: LOW (Max FPS)';
}

function formatFpsQualityTag(quality: GraphicsQuality): string {
  return quality === 'high' ? 'HIGH' : 'LOW';
}

const HUD_CSS = `
.bts-hud-root {
  position: fixed;
  inset: 0;
  z-index: 20;
  pointer-events: none;
  user-select: none;
  font-family: 'Trebuchet MS', 'Segoe UI', system-ui, -apple-system, sans-serif;
  color: #1b1f2a;
  overflow: hidden;
}

.bts-hud-root * {
  box-sizing: border-box;
}

/* Subtle Cinematic Screen Vignette (strictly behind HUD cards) */
.bts-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  background: radial-gradient(
    ellipse at center,
    rgba(10, 16, 28, 0) 60%,
    rgba(10, 16, 28, 0.22) 100%
  );
}

/* Smooth Interior Transition Fade Curtain */
.bts-interior-fade {
  position: fixed;
  inset: 0;
  background: #090d16;
  pointer-events: none;
  z-index: 95;
  opacity: 0;
}

/* Progressive Drunk Visual Screen Overlay (GPU-lightweight, pointer-events: none) */
.bts-drunk-overlay {
  display: none;
  position: fixed;
  inset: -18px;
  pointer-events: none;
  z-index: 15;
  opacity: 0;
  will-change: transform, opacity;
}

.bts-drunk-overlay.active {
  display: block;
}

/* Radiation Screen Filter (Gritty TV Static Grain + Toxic Green-Amber Vignette + Ghosted Pulse) */
.bts-radiation-overlay {
  display: none;
  position: fixed;
  inset: -8px;
  pointer-events: none;
  z-index: 16;
  opacity: 0;
  overflow: hidden;
  will-change: opacity, transform;
}

.bts-radiation-overlay.active {
  display: block;
}

.bts-radiation-grain {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  image-rendering: pixelated;
  mix-blend-mode: screen;
  opacity: 0.12;
}

/* Geiger / Radiation Status Pill (Top-Center) */
.bts-radiation-pill {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 15px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.04em;
  white-space: nowrap;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-radiation-pill.visible {
  display: inline-flex;
}

.bts-radiation-pill.level-warn {
  background: linear-gradient(135deg, #bef264 0%, #facc15 100%);
  color: #1a2e05;
  border-color: #365314;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 14px rgba(163, 230, 53, 0.8);
  animation: bts-hopper-pulse 0.85s ease-in-out infinite;
}

.bts-radiation-pill.level-high {
  background: linear-gradient(135deg, #84cc16 0%, #f59e0b 52%, #ef4444 100%);
  color: #ffffff;
  border-color: #fde047;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 20px rgba(163, 230, 53, 0.95);
  animation: bts-hopper-pulse 0.38s ease-in-out infinite;
}

.bts-radiation-pill.mode-hazmat {
  background: linear-gradient(135deg, #065f46 0%, #10b981 55%, #fde047 100%);
  color: #022c22;
  border-color: #064e3b;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 14px rgba(16, 185, 129, 0.72);
}

/* Drunk Status Pill (Top-Center) */
.bts-drunk-pill {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.04em;
  white-space: nowrap;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-drunk-pill.visible {
  display: inline-flex;
}

.bts-drunk-pill.level-tipsy {
  background: linear-gradient(180deg, #fef3c7 0%, #fde68a 100%);
  color: #78350f;
}

.bts-drunk-pill.level-drunk {
  background: linear-gradient(180deg, #fed7aa 0%, #fb923c 100%);
  color: #431407;
}

.bts-drunk-pill.level-hammered {
  background: linear-gradient(180deg, #d9f99d 0%, #a3e635 100%);
  color: #1a2e05;
  animation: bts-hopper-pulse 0.7s ease-in-out infinite;
}

.bts-drunk-pill.level-vomit {
  background: linear-gradient(180deg, #bef264 0%, #65a30d 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
  animation: bts-hopper-pulse 0.35s ease-in-out infinite;
}

/* Indoor Activity Pose Hint Pill (Bottom-Center) */
.bts-activity-pill {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 6px 15px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(180deg, #e0f2fe 0%, #bae6fd 100%);
  color: #0c4a6e;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.02em;
  white-space: nowrap;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-activity-pill.visible {
  display: inline-flex;
}

/* Red Debt Badge next to Cash Counter */
.bts-debt-badge {
  display: none;
  align-items: center;
  justify-content: center;
  height: 48px;
  padding: 0 12px;
  border: 3px solid #1b1f2a;
  border-radius: 14px;
  background: linear-gradient(180deg, #ef4444 0%, #b91c1c 100%);
  color: #ffffff;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  text-shadow: 1px 1px 0 #450a0a;
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-debt-badge.visible {
  display: inline-flex;
}

/* Shift Clock Pill in top-left bar */
.bts-clock-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 48px;
  padding: 0 13px;
  border: 3px solid #1b1f2a;
  border-radius: 14px;
  background: linear-gradient(180deg, #fffbeb 0%, #fef3c7 100%);
  color: #1e293b;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-clock-pill.mode-sunset {
  background: linear-gradient(180deg, #ffedd5 0%, #fdba74 100%);
  color: #7c2d12;
}

.bts-clock-pill.mode-night {
  background: linear-gradient(180deg, #312e81 0%, #1e1b4b 100%);
  color: #fde68a;
  border-color: #f59e0b;
}

/* Debt Pill inside Depot & End-of-Shift Modal Headers */
.bts-shop-debt-pill {
  display: none;
  padding: 5px 12px;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: linear-gradient(180deg, #fee2e2 0%, #fca5a5 100%);
  color: #7f1d1d;
  font-size: 13px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-shop-debt-pill.visible {
  display: inline-flex;
  align-items: center;
}

.bts-receipt-row.debt-paid {
  color: #9a3412;
  background: #ffedd5;
  padding: 6px 9px;
  border-radius: 8px;
  border: 2px solid #fb923c;
}

.bts-receipt-row.net-banked {
  color: #166534;
  background: #dcfce7;
  padding: 6px 9px;
  border-radius: 8px;
  border: 2px solid #4ade80;
}

.bts-receipt-row.debt-remaining {
  color: #991b1b;
  background: #fef2f2;
  padding: 6px 9px;
  border-radius: 8px;
  border: 2px solid #f87171;
}

.bts-receipt-row.debt-cleared {
  color: #14532d;
  background: linear-gradient(90deg, #dcfce7 0%, #bbf7d0 100%);
  padding: 6px 9px;
  border-radius: 8px;
  border: 2px solid #22c55e;
}

.bts-receipt-row.debt-interest {
  color: #92400e;
  background: linear-gradient(90deg, #fef3c7 0%, #fde68a 100%);
  padding: 6px 9px;
  border-radius: 8px;
  border: 2px solid #f59e0b;
}

/* 3D Speech Bubble Layer */
.bts-bubble-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 1;
}

/* 3D World Floating Score Popup Layer */
.bts-popup-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 2;
}

.bts-world-popup-wrap {
  position: absolute;
  left: 0;
  top: 0;
  will-change: transform, opacity;
  pointer-events: none;
}

.bts-world-popup-text {
  display: inline-block;
  font-size: 22px;
  font-weight: 900;
  letter-spacing: 0.03em;
  line-height: 1.05;
  white-space: nowrap;
  -webkit-text-stroke: 2px #1b1f2a;
  paint-order: stroke fill;
  text-shadow:
    -2px -2px 0 #1b1f2a,
     2px -2px 0 #1b1f2a,
    -2px  2px 0 #1b1f2a,
     2px  2px 0 #1b1f2a,
     0px  4px 0 #1b1f2a;
}

.bts-world-popup-text.color-gold {
  color: #fde047;
}

.bts-world-popup-text.color-red {
  color: #fb7185;
}

.bts-world-popup-text.color-cyan {
  color: #22d3ee;
}

.bts-world-popup-text.color-green {
  color: #4ade80;
}

.bts-bubble-wrap {
  position: absolute;
  left: 0;
  top: 0;
  will-change: transform, opacity;
  pointer-events: none;
}

.bts-bubble {
  position: relative;
  max-width: 240px;
  padding: 7px 12px;
  border-radius: 16px;
  border: 3px solid #1b1f2a;
  background: #ffffff;
  color: #1b1f2a;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.02em;
  line-height: 1.2;
  text-align: center;
  box-shadow: 3px 3px 0 #1b1f2a;
  animation: bts-bubble-pop 0.22s cubic-bezier(0.2, 1.45, 0.4, 1) forwards;
}

.bts-bubble::before {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -11px;
  transform: translateX(-50%);
  width: 0;
  height: 0;
  border-left: 8px solid transparent;
  border-right: 8px solid transparent;
  border-top: 11px solid #1b1f2a;
}

.bts-bubble::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: -6px;
  transform: translateX(-50%);
  width: 0;
  height: 0;
  border-left: 5px solid transparent;
  border-right: 5px solid transparent;
  border-top: 8px solid #ffffff;
}

.bts-bubble.mood-annoyed {
  background: #fffbeb;
}
.bts-bubble.mood-annoyed::after {
  border-top-color: #fffbeb;
}

.bts-bubble.mood-panic {
  background: #fef08a;
  color: #991b1b;
  animation: bts-bubble-pop 0.18s cubic-bezier(0.2, 1.45, 0.4, 1) forwards,
             bts-bubble-jitter 0.16s linear infinite 0.18s;
}
.bts-bubble.mood-panic::after {
  border-top-color: #fef08a;
}

.bts-bubble.mood-furious {
  background: #fee2e2;
  color: #7f1d1d;
  border-color: #7f1d1d;
  box-shadow: 3px 3px 0 #7f1d1d;
  animation: bts-bubble-pop 0.18s cubic-bezier(0.2, 1.45, 0.4, 1) forwards,
             bts-bubble-jitter 0.14s linear infinite 0.18s;
}
.bts-bubble.mood-furious::before {
  border-top-color: #7f1d1d;
}
.bts-bubble.mood-furious::after {
  border-top-color: #fee2e2;
}

.bts-bubble.mood-cheer {
  background: #dcfce7;
  color: #14532d;
}
.bts-bubble.mood-cheer::after {
  border-top-color: #dcfce7;
}

.bts-bubble.mood-police {
  background: #eff6ff;
  color: #1e3a8a;
  border-color: #1e3a8a;
  animation: bts-bubble-pop 0.18s cubic-bezier(0.2, 1.45, 0.4, 1) forwards,
             bts-police-bubble-glow 0.55s ease-in-out infinite 0.18s;
}
.bts-bubble.mood-police::before {
  border-top-color: #1e3a8a;
}
.bts-bubble.mood-police::after {
  border-top-color: #eff6ff;
}
.bts-bubble.mood-police .bts-bubble-text::before {
  content: '📢 ';
}

@keyframes bts-police-bubble-glow {
  0%, 100% {
    box-shadow: 3px 3px 0 #1e3a8a, 0 0 12px rgba(239, 68, 68, 0.85);
  }
  50% {
    box-shadow: 3px 3px 0 #1e3a8a, 0 0 14px rgba(37, 99, 235, 0.9);
  }
}

@keyframes bts-bubble-pop {
  0% { transform: scale(0.35); opacity: 0; }
  100% { transform: scale(1); opacity: 1; }
}

@keyframes bts-bubble-jitter {
  0% { transform: translate(0, 0) rotate(0deg); }
  25% { transform: translate(-2px, 1px) rotate(-1.5deg); }
  50% { transform: translate(2px, -1px) rotate(1.5deg); }
  75% { transform: translate(-1px, -2px) rotate(-1deg); }
  100% { transform: translate(0, 0) rotate(0deg); }
}

/* HUD Card Base */
.bts-card {
  background: rgba(255, 255, 255, 0.95);
  border: 3px solid #1b1f2a;
  border-radius: 14px;
  box-shadow: 4px 4px 0 #1b1f2a;
}

/* Top-Left Panel */
.bts-top-left {
  position: absolute;
  top: 16px;
  left: 16px;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.bts-cash-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.bts-cash-card {
  min-width: 148px;
  padding: 8px 13px;
  background: linear-gradient(180deg, #f0fdf4 0%, #dcfce7 100%);
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.bts-cash-label {
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #166534;
}

.bts-cash-value {
  font-size: 26px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  color: #14532d;
  line-height: 1;
  transition: transform 0.14s ease-out;
}

.bts-cash-value.pop {
  animation: bts-cash-pop 0.34s cubic-bezier(0.2, 1.6, 0.4, 1);
}

@keyframes bts-cash-pop {
  0% { transform: scale(1); }
  35% { transform: scale(1.28) rotate(-3deg); color: #15803d; }
  100% { transform: scale(1); }
}

.bts-mute-btn {
  pointer-events: auto;
  cursor: pointer;
  height: 48px;
  min-width: 48px;
  padding: 0 12px;
  border: 3px solid #1b1f2a;
  border-radius: 14px;
  background: #fef9c3;
  color: #1b1f2a;
  font-size: 18px;
  font-weight: 900;
  box-shadow: 4px 4px 0 #1b1f2a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.15s ease;
}

.bts-mute-btn:hover {
  background: #fde047;
}

.bts-mute-btn:active {
  transform: translate(2px, 2px);
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-mute-btn.muted {
  background: #fee2e2;
  color: #991b1b;
}

.bts-time-pill {
  pointer-events: auto;
  cursor: pointer;
  height: 48px;
  padding: 0 11px;
  border: 3px solid #1b1f2a;
  border-radius: 14px;
  background: linear-gradient(180deg, #e0f2fe 0%, #bae6fd 100%);
  color: #0c4a6e;
  font-size: 12.5px;
  font-weight: 900;
  letter-spacing: 0.02em;
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.08s ease, box-shadow 0.08s ease, filter 0.14s ease, background 0.2s ease;
}

.bts-time-pill:hover {
  filter: brightness(1.06);
}

.bts-time-pill:active {
  transform: translate(2px, 2px);
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-time-pill.mode-sunset {
  background: linear-gradient(180deg, #fed7aa 0%, #fb923c 100%);
  color: #431407;
}

.bts-time-pill.mode-night {
  background: linear-gradient(180deg, #312e81 0%, #1e1b4b 100%);
  color: #e0e7ff;
}

.bts-time-pill.tip-closed {
  border-color: #f59e0b;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 12px rgba(245, 158, 11, 0.72);
  color: #fef08a;
}

.bts-bloom-pill {
  pointer-events: auto;
  cursor: pointer;
  height: 48px;
  padding: 0 11px;
  border: 3px solid #f59e0b;
  border-radius: 14px;
  background: linear-gradient(180deg, #fffbeb 0%, #fef08a 100%);
  color: #78350f;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.02em;
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 12px rgba(251, 191, 36, 0.72);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.08s ease, box-shadow 0.14s ease, filter 0.14s ease, background 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}

.bts-bloom-pill:hover {
  filter: brightness(1.06);
}

.bts-bloom-pill:active {
  transform: translate(2px, 2px);
  box-shadow: 2px 2px 0 #1b1f2a, 0 0 8px rgba(251, 191, 36, 0.55);
}

.bts-bloom-pill.bloom-off {
  border-color: #475569;
  background: linear-gradient(180deg, #e2e8f0 0%, #cbd5e1 100%);
  color: #475569;
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-bloom-pill.bloom-off:active {
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-menu-pill {
  pointer-events: auto;
  cursor: pointer;
  height: 48px;
  padding: 0 12px;
  border: 3px solid #1b1f2a;
  border-radius: 14px;
  background: linear-gradient(180deg, #ffffff 0%, #e2e8f0 100%);
  color: #1b1f2a;
  font-size: 12.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.14s ease;
}

.bts-menu-pill:hover {
  background: linear-gradient(180deg, #fef9c3 0%, #fde047 100%);
}

.bts-menu-pill:active {
  transform: translate(2px, 2px);
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-fps-pill {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  height: 36px;
  padding: 0 11px;
  border: 3px solid #1b1f2a;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.9);
  color: #4ade80;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-fps-pill.visible {
  display: inline-flex;
}

.bts-fps-pill.fps-good {
  color: #4ade80;
}

.bts-fps-pill.fps-mid {
  color: #fbbf24;
}

.bts-fps-pill.fps-low {
  color: #f87171;
}

.bts-menace-card {
  width: 344px;
  padding: 10px 12px;
  background: #ffffff;
}

.bts-menace-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.bts-menace-label {
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: #9a3412;
}

.bts-menace-rank {
  font-size: 12px;
  font-weight: 900;
  padding: 2px 8px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #ffedd5;
  color: #7c2d12;
  white-space: nowrap;
}

.bts-bar-track {
  position: relative;
  height: 16px;
  width: 100%;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: #e5e7eb;
  overflow: hidden;
}

.bts-menace-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #4ade80 0%, #facc15 35%, #fb923c 65%, #ef4444 88%, #d946ef 100%);
  transition: width 0.2s ease-out;
}

.bts-menace-pct {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 900;
  color: #1b1f2a;
  text-shadow: 0 0 3px rgba(255, 255, 255, 0.9);
  font-variant-numeric: tabular-nums;
}

/* Worker Health Bar & Stealth Badge */
.bts-health-row {
  display: none;
  align-items: center;
  gap: 8px;
}

.bts-health-row.visible {
  display: flex;
}

.bts-health-card {
  width: 248px;
  padding: 8px 12px;
  background: linear-gradient(180deg, #fff1f2 0%, #ffe4e6 100%);
}

.bts-health-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 5px;
}

.bts-health-label {
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #9f1239;
}

.bts-health-val {
  font-size: 12px;
  font-weight: 900;
  color: #881337;
  font-variant-numeric: tabular-nums;
}

.bts-health-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #22c55e 0%, #4ade80 100%);
  transition: width 0.16s ease-out, background 0.2s ease;
}

.bts-health-fill.hp-warn {
  background: linear-gradient(90deg, #f59e0b 0%, #fbbf24 100%);
}

.bts-health-fill.hp-crit {
  background: linear-gradient(90deg, #dc2626 0%, #f87171 100%);
  animation: bts-hopper-pulse 0.55s ease-in-out infinite;
}

/* Bin Truck Durability Bar */
.bts-truck-hp-card {
  display: none;
  width: 344px;
  padding: 9px 12px;
  background: linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%);
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
}

.bts-truck-hp-card.visible {
  display: block;
}

.bts-truck-hp-card.hp-warn {
  background: linear-gradient(180deg, #fffbeb 0%, #fef3c7 100%);
  border-color: #b45309;
}

.bts-truck-hp-card.hp-crit {
  background: linear-gradient(180deg, #fef2f2 0%, #fee2e2 100%);
  border-color: #b91c1c;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(239, 68, 68, 0.72);
}

.bts-truck-hp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 5px;
}

.bts-truck-hp-label {
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #1e293b;
}

.bts-truck-hp-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bts-truck-hp-val {
  font-size: 12px;
  font-weight: 900;
  color: #0f172a;
  font-variant-numeric: tabular-nums;
}

.bts-truck-hp-hint {
  display: none;
  padding: 2px 7px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #fde047;
  color: #713f12;
  font-size: 10.5px;
  font-weight: 900;
  white-space: nowrap;
}

.bts-truck-hp-hint.visible {
  display: inline-block;
}

.bts-truck-hp-hint.crit {
  background: #ef4444;
  color: #ffffff;
  animation: bts-hopper-pulse 0.5s ease-in-out infinite;
}

.bts-truck-hp-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #16a34a 0%, #4ade80 100%);
  transition: width 0.16s ease-out, background 0.2s ease;
}

.bts-truck-hp-fill.hp-warn {
  background: linear-gradient(90deg, #d97706 0%, #fbbf24 100%);
}

.bts-truck-hp-fill.hp-crit {
  background: linear-gradient(90deg, #b91c1c 0%, #f87171 100%);
  animation: bts-hopper-pulse 0.5s ease-in-out infinite;
}

/* On-Foot Stamina Bar (bright electric cyan/gold like Turbo Boost) */
.bts-stamina-card {
  display: none;
  width: 248px;
  padding: 8px 12px;
  background: linear-gradient(180deg, #f0f9ff 0%, #e0f2fe 100%);
}

.bts-stamina-card.visible {
  display: block;
}

.bts-stamina-card.stamina-low {
  background: linear-gradient(180deg, #fff7ed 0%, #ffedd5 100%);
  border-color: #c2410c;
  animation: bts-stamina-low-pulse 0.45s ease-in-out infinite;
}

.bts-stamina-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 5px;
}

.bts-stamina-label {
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #0369a1;
}

.bts-stamina-card.stamina-low .bts-stamina-label {
  color: #c2410c;
}

.bts-stamina-val {
  font-size: 11.5px;
  font-weight: 900;
  color: #0c4a6e;
  font-variant-numeric: tabular-nums;
}

.bts-stamina-track {
  position: relative;
  height: 14px;
  width: 100%;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: #0f172a;
  overflow: hidden;
}

.bts-stamina-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #06b6d4 0%, #22d3ee 48%, #facc15 84%, #f59e0b 100%);
  box-shadow: 0 0 8px rgba(34, 211, 238, 0.72);
  transition: width 0.08s linear;
}

.bts-stamina-card.stamina-low .bts-stamina-fill {
  background: linear-gradient(90deg, #f97316 0%, #ef4444 100%);
  box-shadow: 0 0 10px rgba(239, 68, 68, 0.9);
}

@keyframes bts-stamina-low-pulse {
  0%, 100% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 8px rgba(239, 68, 68, 0.45);
  }
  50% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(249, 115, 22, 0.92);
  }
}

.bts-hidden-badge {
  display: none;
  align-items: center;
  gap: 5px;
  padding: 8px 13px;
  border-radius: 999px;
  border: 3px solid #14532d;
  background: linear-gradient(180deg, #bbf7d0 0%, #4ade80 100%);
  color: #052e16;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(34, 197, 94, 0.72);
  animation: bts-stealth-glow 1.3s ease-in-out infinite;
}

.bts-hidden-badge.visible {
  display: inline-flex;
}

@keyframes bts-stealth-glow {
  0%, 100% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 10px rgba(34, 197, 94, 0.55);
  }
  50% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 20px rgba(74, 222, 128, 0.95);
  }
}

/* Top-Center Audio Banner & Toast Feed */
.bts-top-center {
  position: absolute;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: min(440px, 56vw);
}

.bts-audio-banner {
  padding: 7px 16px;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: rgba(254, 249, 195, 0.96);
  box-shadow: 3px 3px 0 #1b1f2a;
  font-size: 13px;
  font-weight: 800;
  color: #1b1f2a;
  text-align: center;
  transition: opacity 0.3s ease, transform 0.3s ease;
}

.bts-audio-banner.hidden {
  opacity: 0;
  transform: translateY(-10px);
  display: none;
}

/* Police Pursuit Siren Banner */
.bts-driving-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 18px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(90deg, #0f172a 0%, #1e3a8a 100%);
  color: #f8fafc;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-align: center;
  text-shadow: 1.5px 1.5px 0 #020617;
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 12px rgba(56, 189, 248, 0.45);
}

.bts-driving-banner.visible {
  display: inline-flex;
}

.bts-driving-banner.siren-active {
  animation: bts-police-siren-flash 0.5s linear infinite;
}

/* Cozy Indoor Location Banner */
.bts-interior-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 18px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(90deg, #fef3c7 0%, #fde68a 52%, #fed7aa 100%);
  color: #451a03;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-align: center;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.72);
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(251, 191, 36, 0.55);
}

.bts-interior-banner.visible {
  display: inline-flex;
}

.bts-police-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 18px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  color: #ffffff;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-align: center;
  text-shadow: 1.5px 1.5px 0 #0f172a;
  white-space: nowrap;
  animation: bts-police-siren-flash 0.52s linear infinite;
}

.bts-police-banner.visible {
  display: inline-flex;
}

.bts-police-banner.exhausted {
  animation: none;
  background: linear-gradient(90deg, #f59e0b 0%, #fde047 50%, #eab308 100%);
  color: #451a03;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.7);
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(250, 204, 21, 0.85);
}

/* Witness Calling Council Alert Pill */
.bts-witness-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 18px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  color: #ffffff;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-align: center;
  text-shadow: 1.5px 1.5px 0 #450a0a;
  white-space: nowrap;
  animation: bts-witness-flash 0.6s ease-in-out infinite;
}

.bts-witness-banner.visible {
  display: inline-flex;
}

@keyframes bts-witness-flash {
  0%, 100% {
    background: linear-gradient(90deg, #ea580c 0%, #dc2626 100%);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(234, 88, 12, 0.8);
    transform: scale(1);
  }
  50% {
    background: linear-gradient(90deg, #f97316 0%, #ef4444 100%);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 22px rgba(239, 68, 68, 0.95);
    transform: scale(1.04);
  }
}

/* Active Black Hole Countdown Banner */
.bts-blackhole-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 10px 20px;
  border-radius: 999px;
  border: 3.5px solid #1b1f2a;
  color: #ffffff;
  font-size: 14.5px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-align: center;
  text-shadow: 2px 2px 0 #090414;
  white-space: nowrap;
  animation: bts-blackhole-flash 0.42s ease-in-out infinite;
}

.bts-blackhole-banner.visible {
  display: inline-flex;
}

/* Alpine Ski Lift Ride Banner */
.bts-skilift-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 9px 20px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(90deg, #0284c7 0%, #38bdf8 48%, #facc15 100%);
  color: #0f172a;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-align: center;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.72);
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(56, 189, 248, 0.85);
  animation: bts-skilift-glow 0.9s ease-in-out infinite;
}

.bts-skilift-banner.visible {
  display: inline-flex;
}

/* Flyable UFO Top-Center Flight HUD Banner */
.bts-ufo-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 9px 20px;
  border-radius: 999px;
  border: 3px solid #22d3ee;
  background: linear-gradient(90deg, #0f172a 0%, #1e1b4b 45%, #064e3b 100%);
  color: #a7f3d0;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-align: center;
  text-shadow: 0 1px 4px rgba(34, 211, 238, 0.65);
  white-space: nowrap;
  box-shadow: 4px 4px 0 #020617, 0 0 20px rgba(34, 211, 238, 0.72);
}

.bts-ufo-banner.visible {
  display: inline-flex;
}

@keyframes bts-skilift-glow {
  0%, 100% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(56, 189, 248, 0.75);
    transform: scale(1);
  }
  50% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 24px rgba(250, 204, 21, 0.95);
    transform: scale(1.03);
  }
}

/* Alpine Black Ice Slippery Pill */
.bts-ice-banner {
  display: none;
  pointer-events: none;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 7px 17px;
  border-radius: 999px;
  border: 3px solid #0284c7;
  background: linear-gradient(135deg, #e0f2fe 0%, #bae6fd 52%, #7dd3fc 100%);
  color: #0c4a6e;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-align: center;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.9);
  white-space: nowrap;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(125, 211, 252, 0.92);
  animation: bts-ice-shimmer 0.75s ease-in-out infinite;
}

.bts-ice-banner.visible {
  display: inline-flex;
}

@keyframes bts-ice-shimmer {
  0%, 100% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 12px rgba(125, 211, 252, 0.78);
  }
  50% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 22px rgba(224, 242, 254, 1);
  }
}

@keyframes bts-blackhole-flash {
  0%, 100% {
    background: linear-gradient(90deg, #581c87 0%, #9333ea 50%, #dc2626 100%);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 20px rgba(168, 85, 247, 0.95);
    transform: scale(1.03);
  }
  50% {
    background: linear-gradient(90deg, #dc2626 0%, #d946ef 50%, #4c1d95 100%);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 24px rgba(239, 68, 68, 0.95);
    transform: scale(0.99);
  }
}

/* Flashing Red/Blue Arrest Struggle Progress Bar */
.bts-arrest-card {
  display: none;
  flex-direction: column;
  gap: 7px;
  width: min(520px, 92vw);
  padding: 11px 16px 12px;
  border-radius: 16px;
  border: 3.5px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
  text-shadow: 1.5px 1.5px 0 #0f172a;
  animation: bts-police-siren-flash 0.38s linear infinite;
}

.bts-arrest-card.visible {
  display: flex;
}

.bts-arrest-title {
  font-size: 14.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  line-height: 1.2;
}

.bts-arrest-track {
  position: relative;
  height: 20px;
  width: 100%;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: rgba(15, 23, 42, 0.86);
  overflow: hidden;
}

.bts-arrest-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #ef4444 0%, #fde047 50%, #3b82f6 100%);
  background-size: 200% 100%;
  animation: bts-arrest-fill-pulse 0.45s linear infinite;
  transition: width 0.06s linear;
}

@keyframes bts-arrest-fill-pulse {
  0% { background-position: 0% 50%; filter: brightness(1.05); }
  50% { background-position: 100% 50%; filter: brightness(1.32); }
  100% { background-position: 0% 50%; filter: brightness(1.05); }
}

.bts-arrest-pct {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11.5px;
  font-weight: 900;
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #0f172a;
  font-variant-numeric: tabular-nums;
}

@keyframes bts-police-siren-flash {
  0%, 49% {
    background: linear-gradient(90deg, #dc2626 0%, #ef4444 65%, #1d4ed8 100%);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(239, 68, 68, 0.85);
    transform: scale(1.02);
  }
  50%, 100% {
    background: linear-gradient(90deg, #1d4ed8 0%, #2563eb 65%, #dc2626 100%);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(37, 99, 235, 0.85);
    transform: scale(1);
  }
}

/* Live Chaos Combo Meter */
.bts-combo-card {
  display: none;
  flex-direction: column;
  gap: 6px;
  min-width: 248px;
  padding: 8px 14px 9px;
  border-radius: 16px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(135deg, #fff7ed 0%, #fef08a 52%, #fed7aa 100%);
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(249, 115, 22, 0.45);
  pointer-events: none;
}

.bts-combo-card.visible {
  display: flex;
  animation: bts-combo-pop-in 0.24s cubic-bezier(0.2, 1.55, 0.4, 1) forwards;
}

.bts-combo-card.bump {
  animation: bts-combo-bump 0.28s cubic-bezier(0.2, 1.65, 0.4, 1) forwards;
}

.bts-combo-card.tier-hot {
  background: linear-gradient(135deg, #fef08a 0%, #fb923c 65%, #f87171 100%);
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 22px rgba(239, 68, 68, 0.65);
}

.bts-combo-card.tier-menace {
  background: linear-gradient(135deg, #fde047 0%, #f97316 42%, #ef4444 76%, #d946ef 100%);
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 26px rgba(217, 70, 239, 0.75);
}

.bts-combo-header {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.bts-combo-title {
  font-size: 16px;
  font-weight: 900;
  letter-spacing: 0.04em;
  color: #7c2d12;
  text-shadow: 1px 1px 0 rgba(255, 255, 255, 0.75);
  font-variant-numeric: tabular-nums;
}

.bts-combo-card.tier-menace .bts-combo-title {
  color: #ffffff;
  text-shadow: 2px 2px 0 #1b1f2a;
}

.bts-combo-spice {
  display: none;
  padding: 2px 8px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #dc2626;
  color: #fef08a;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-combo-spice.visible {
  display: inline-block;
}

.bts-combo-track {
  height: 11px;
  width: 100%;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: rgba(27, 31, 42, 0.22);
  overflow: hidden;
}

.bts-combo-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #fde047 0%, #fb923c 35%, #ef4444 70%, #fde047 100%);
  background-size: 200% 100%;
  animation: bts-fire-flow 0.9s linear infinite;
  transform-origin: left center;
}

@keyframes bts-fire-flow {
  0% { background-position: 0% 50%; }
  100% { background-position: 200% 50%; }
}

@keyframes bts-combo-pop-in {
  0% { opacity: 0; transform: scale(0.55) translateY(-8px); }
  100% { opacity: 1; transform: scale(1) translateY(0); }
}

@keyframes bts-combo-bump {
  0% { transform: scale(1); }
  35% { transform: scale(1.16) rotate(-1.5deg); }
  70% { transform: scale(0.97) rotate(0.8deg); }
  100% { transform: scale(1) rotate(0deg); }
}

.bts-toast-stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.bts-toast {
  padding: 7px 16px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  box-shadow: 3px 3px 0 #1b1f2a;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.02em;
  text-align: center;
  animation: bts-toast-in 0.25s cubic-bezier(0.2, 1.5, 0.4, 1) forwards;
  transition: opacity 0.35s ease, transform 0.35s ease;
}

.bts-toast.variant-cash {
  background: #86efac;
  color: #14532d;
}

.bts-toast.variant-menace {
  background: linear-gradient(90deg, #fdba74 0%, #fca5a5 100%);
  color: #7f1d1d;
}

.bts-toast.variant-info {
  background: #bae6fd;
  color: #0c4a6e;
}

.bts-toast.leaving {
  opacity: 0;
  transform: translateY(-16px) scale(0.92);
}

@keyframes bts-toast-in {
  0% { opacity: 0; transform: translateY(12px) scale(0.75); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}

/* Top-Right Shift Checklist Clipboard */
.bts-checklist-wrap {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 3;
  width: 274px;
}

.bts-clipboard {
  position: relative;
  background: #fffbeb;
  border: 3px solid #1b1f2a;
  border-radius: 14px;
  box-shadow: 4px 4px 0 #1b1f2a;
  overflow: hidden;
}

.bts-clipboard-header {
  pointer-events: auto;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: #d97706;
  color: #ffffff;
  border-bottom: 3px solid #1b1f2a;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-shadow: 1px 1px 0 #1b1f2a;
}

.bts-clipboard-header:hover {
  background: #b45309;
}

.bts-clipboard.collapsed .bts-clipboard-header {
  border-bottom: none;
}

.bts-clipboard-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bts-clipboard-toggle {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(27, 31, 42, 0.35);
  border: 1.5px solid rgba(255, 255, 255, 0.6);
  text-shadow: none;
}

.bts-clipboard-body {
  padding: 8px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background-image: repeating-linear-gradient(
    to bottom,
    transparent,
    transparent 27px,
    rgba(217, 119, 6, 0.13) 28px
  );
}

.bts-clipboard.collapsed .bts-clipboard-body {
  display: none;
}

.bts-objective-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 7px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 800;
  line-height: 1.25;
  background: rgba(255, 255, 255, 0.72);
  border: 2px solid rgba(27, 31, 42, 0.14);
}

.bts-objective-row.is-mischief {
  background: rgba(254, 226, 226, 0.65);
  border-color: rgba(185, 28, 28, 0.25);
}

.bts-objective-row.completed {
  background: rgba(220, 252, 231, 0.8);
  border-color: rgba(22, 101, 52, 0.3);
  color: #166534;
}

.bts-objective-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.bts-obj-check {
  font-size: 15px;
  line-height: 1;
  flex-shrink: 0;
}

.bts-obj-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.bts-objective-row.completed .bts-obj-label {
  text-decoration: line-through;
  opacity: 0.78;
}

.bts-obj-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.bts-mischief-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 999px;
  background: #ef4444;
  color: #ffffff;
  border: 1.5px solid #1b1f2a;
}

.bts-obj-progress {
  font-size: 11.5px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 6px;
  background: #ffffff;
  border: 1.5px solid #1b1f2a;
}

.bts-objective-empty {
  font-size: 12px;
  font-weight: 700;
  color: #78716c;
  text-align: center;
  padding: 6px 0;
}

/* Bottom-Left Minimap + Controls Strip */
.bts-bottom-left {
  position: absolute;
  bottom: 16px;
  left: 16px;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  max-width: min(490px, 48vw);
}

.bts-minimap-card {
  display: none;
  position: relative;
  width: 166px;
  height: 166px;
  border-radius: 16px;
  border: 3px solid #1b1f2a;
  background: #1e293b;
  box-shadow: 4px 4px 0 #1b1f2a;
  overflow: hidden;
}

.bts-minimap-card.visible {
  display: block;
}

.bts-minimap-card.indoors-dim {
  opacity: 0.38;
  filter: saturate(0.45);
  transition: opacity 0.24s ease, filter 0.24s ease;
}

.bts-minimap-canvas {
  display: block;
  width: 160px;
  height: 160px;
}

.bts-minimap-tag {
  position: absolute;
  top: 4px;
  left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.78);
  border: 1.5px solid rgba(255, 255, 255, 0.35);
  color: #f8fafc;
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  pointer-events: none;
}

.bts-gamepad-pill {
  display: none;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: #4ade80;
  color: #052e16;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.04em;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 12px rgba(74, 222, 128, 0.75);
}

.bts-gamepad-pill.visible {
  display: inline-flex;
}

.bts-radio-drop-pill {
  display: none;
  align-items: center;
  gap: 6px;
  padding: 6px 13px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(135deg, #22d3ee 0%, #fde047 100%);
  color: #082f49;
  font-size: 12.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 12px rgba(34, 211, 238, 0.65);
}

.bts-radio-drop-pill.visible {
  display: inline-flex;
}

.bts-radio-drop-pill.cooling {
  background: linear-gradient(180deg, #e2e8f0 0%, #cbd5e1 100%);
  color: #475569;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-controls-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  padding: 8px 12px;
  background: rgba(27, 31, 42, 0.88);
  color: #f8fafc;
  border: 3px solid #1b1f2a;
  border-radius: 12px;
  box-shadow: 4px 4px 0 rgba(0, 0, 0, 0.35);
  font-size: 11.5px;
  font-weight: 700;
}

.bts-ctrl-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.bts-kbd {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  background: #fef08a;
  color: #1b1f2a;
  border: 1.5px solid #1b1f2a;
  font-size: 10.5px;
  font-weight: 900;
  letter-spacing: 0.02em;
}

/* Bottom-Center Prompt Stack (Bribe Prompt + Context Prompt) */
.bts-bottom-center {
  position: absolute;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.bts-bribe-prompt {
  display: none;
  padding: 9px 20px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(135deg, #fde047 0%, #4ade80 100%);
  color: #052e16;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(74, 222, 128, 0.75);
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.03em;
  white-space: nowrap;
  animation: bts-pulse-prompt 0.95s ease-in-out infinite;
}

.bts-bribe-prompt.visible {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bts-secondary-prompt {
  display: none;
  padding: 8px 18px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.03em;
  white-space: nowrap;
}

.bts-secondary-prompt.visible {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bts-secondary-prompt.mode-changeroom {
  background: linear-gradient(135deg, #2dd4bf 0%, #38bdf8 55%, #fde047 100%);
  color: #0f172a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(45, 212, 191, 0.8);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-secondary-prompt.mode-wheelbin {
  background: linear-gradient(135deg, #fef08a 0%, #facc15 100%);
  color: #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(250, 204, 21, 0.72);
}

.bts-secondary-prompt.mode-wheelbin.is-wheeling {
  background: linear-gradient(135deg, #86efac 0%, #22c55e 100%);
  color: #052e16;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(34, 197, 94, 0.78);
}

.bts-context-prompt {
  display: none;
  padding: 10px 20px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a;
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.03em;
  white-space: nowrap;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.bts-context-prompt.visible {
  display: inline-block;
  opacity: 1;
  transform: translateY(0);
}

.bts-context-prompt.mode-depot {
  background: linear-gradient(135deg, #38bdf8 0%, #fde047 100%);
  color: #0f172a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(56, 189, 248, 0.8);
  animation: bts-pulse-prompt 1.0s ease-in-out infinite;
}

.bts-context-prompt.mode-tip {
  background: #fde047;
  color: #1b1f2a;
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-school {
  background: linear-gradient(180deg, #fef08a 0%, #facc15 100%);
  color: #1b1f2a;
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-hospital {
  background: linear-gradient(135deg, #ef4444 0%, #dc2626 52%, #06b6d4 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-school-hint {
  background: rgba(254, 249, 195, 0.96);
  color: #713f12;
  font-size: 13.5px;
}

.bts-context-prompt.mode-hospital-hint {
  background: rgba(236, 254, 255, 0.96);
  color: #991b1b;
  font-size: 13.5px;
}

.bts-context-prompt.mode-lifeguard {
  background: linear-gradient(135deg, #fb923c 0%, #f97316 52%, #22d3ee 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-lifeguard-hint {
  background: rgba(255, 247, 237, 0.96);
  color: #9a3412;
  font-size: 13.5px;
}

.bts-context-prompt.mode-taxi {
  background: linear-gradient(135deg, #fde047 0%, #f59e0b 100%);
  color: #1b1f2a;
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-taxi-hint {
  background: rgba(254, 249, 195, 0.96);
  color: #713f12;
  font-size: 13.5px;
}

.bts-context-prompt.mode-ski-patrol {
  background: linear-gradient(135deg, #ef4444 0%, #dc2626 52%, #f8fafc 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(239, 68, 68, 0.75);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-summit-lodge {
  background: linear-gradient(135deg, #38bdf8 0%, #0ea5e9 45%, #fde047 100%);
  color: #0f172a;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.7);
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(56, 189, 248, 0.8);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-chalet-shuttle {
  background: linear-gradient(135deg, #f59e0b 0%, #fbbf24 55%, #fde68a 100%);
  color: #451a03;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(245, 158, 11, 0.78);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-launch-pad {
  background: linear-gradient(135deg, #22d3ee 0%, #10b981 55%, #4ade80 100%);
  color: #052e16;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.65);
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(74, 222, 128, 0.85);
  animation: bts-pulse-prompt 1.0s ease-in-out infinite;
}

.bts-context-prompt.mode-containment {
  background: linear-gradient(135deg, #f59e0b 0%, #eab308 55%, #fef08a 100%);
  color: #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(245, 158, 11, 0.85);
  animation: bts-pulse-prompt 1.0s ease-in-out infinite;
}

.bts-context-prompt.mode-smuggle-drop {
  background: linear-gradient(135deg, #7c3aed 0%, #a855f7 55%, #d8b4fe 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #2e1065;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(168, 85, 247, 0.88);
  animation: bts-pulse-prompt 1.0s ease-in-out infinite;
}

.bts-context-prompt.mode-security-drop {
  background: linear-gradient(135deg, #0f172a 0%, #1e293b 55%, #0284c7 100%);
  color: #e0f2fe;
  border-color: #38bdf8;
  text-shadow: 1.5px 1.5px 0 #020617;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(56, 189, 248, 0.85);
  animation: bts-pulse-prompt 1.0s ease-in-out infinite;
}

.bts-context-prompt.mode-board-ufo {
  background: linear-gradient(135deg, #06b6d4 0%, #10b981 55%, #a3e635 100%);
  color: #052e16;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.7);
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 20px rgba(74, 222, 128, 0.92);
  animation: bts-pulse-prompt 0.95s ease-in-out infinite;
}

.bts-context-prompt.mode-area51 {
  background: linear-gradient(135deg, #1e1b4b 0%, #6d28d9 52%, #06b6d4 100%);
  color: #f0fdfa;
  border-color: #22d3ee;
  text-shadow: 1.5px 1.5px 0 #0f172a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 18px rgba(168, 85, 247, 0.88);
  animation: bts-pulse-prompt 1.0s ease-in-out infinite;
}

.bts-context-prompt.mode-yeet {
  background: #fb923c;
  color: #1b1f2a;
}

.bts-context-prompt.mode-grab {
  background: #67e8f9;
  color: #083344;
}

.bts-context-prompt.mode-servo {
  background: linear-gradient(135deg, #22d3ee 0%, #fde047 55%, #fb923c 100%);
  color: #1b1f2a;
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-enter-truck {
  background: linear-gradient(180deg, #86efac 0%, #4ade80 100%);
  color: #052e16;
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-hijack {
  background: linear-gradient(135deg, #38bdf8 0%, #fde047 100%);
  color: #0f172a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(56, 189, 248, 0.72);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-jail {
  background: linear-gradient(135deg, #fde047 0%, #f97316 100%);
  color: #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(249, 115, 22, 0.72);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-doorway {
  background: linear-gradient(135deg, #fde047 0%, #fbbf24 55%, #fb923c 100%);
  color: #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(251, 191, 36, 0.78);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

.bts-context-prompt.mode-interior {
  background: linear-gradient(135deg, #a7f3d0 0%, #34d399 52%, #fde047 100%);
  color: #064e3b;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(52, 211, 153, 0.78);
  animation: bts-pulse-prompt 1.05s ease-in-out infinite;
}

@keyframes bts-pulse-prompt {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.05); }
}

/* Bottom-Right Speedometer, Turbo Boost & Hopper Gauge */
.bts-bottom-right {
  position: absolute;
  bottom: 16px;
  right: 16px;
  z-index: 3;
  width: 326px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bts-speed-boost-row {
  display: flex;
  align-items: stretch;
  gap: 8px;
}

.bts-speed-card {
  flex: 1.08;
  padding: 10px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: #ffffff;
}

.bts-boost-card {
  flex: 1;
  padding: 9px 11px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
  background: linear-gradient(180deg, #f0f9ff 0%, #e0f2fe 100%);
  transition: background 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}

.bts-boost-card.boosting {
  background: linear-gradient(180deg, #fff7ed 0%, #fed7aa 100%);
  border-color: #9a3412;
  animation: bts-boost-pulse 0.32s ease-in-out infinite;
}

.bts-boost-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #0369a1;
}

.bts-boost-card.boosting .bts-boost-header {
  color: #c2410c;
}

.bts-boost-pct {
  font-variant-numeric: tabular-nums;
}

.bts-boost-track {
  position: relative;
  height: 15px;
  width: 100%;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: #0f172a;
  overflow: hidden;
}

.bts-boost-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #06b6d4 0%, #22d3ee 42%, #f59e0b 78%, #f97316 100%);
  transition: width 0.08s linear;
}

.bts-boost-card.boosting .bts-boost-fill {
  background: linear-gradient(90deg, #fde047 0%, #fb923c 45%, #ef4444 100%);
  box-shadow: 0 0 12px rgba(249, 115, 22, 0.9);
}

@keyframes bts-boost-pulse {
  0%, 100% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 12px rgba(249, 115, 22, 0.7);
    transform: scale(1);
  }
  50% {
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 22px rgba(251, 146, 60, 0.98);
    transform: scale(1.03);
  }
}

.bts-speed-readout {
  display: flex;
  align-items: baseline;
  gap: 5px;
}

.bts-speed-num {
  font-size: 32px;
  font-weight: 900;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: #1b1f2a;
}

.bts-speed-unit {
  font-size: 12px;
  font-weight: 900;
  color: #475569;
  text-transform: uppercase;
}

.bts-speed-badges {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.bts-badge {
  display: none;
  padding: 2px 8px;
  border-radius: 7px;
  border: 2px solid #1b1f2a;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.05em;
}

.bts-badge.visible {
  display: inline-block;
}

.bts-badge-rev {
  background: #ef4444;
  color: #ffffff;
}

.bts-badge-cam {
  background: #22d3ee;
  color: #083344;
}

.bts-badge-mech {
  background: linear-gradient(135deg, #a855f7 0%, #f97316 100%);
  color: #ffffff;
  text-shadow: 1px 1px 0 #1b1f2a;
  white-space: nowrap;
  animation: bts-mech-glow 0.95s ease-in-out infinite;
}

.bts-badge-submerged {
  background: linear-gradient(135deg, #0369a1 0%, #06b6d4 100%);
  color: #ffffff;
  text-shadow: 1px 1px 0 #082f49;
  white-space: nowrap;
  box-shadow: 0 0 10px rgba(6, 182, 212, 0.8);
}

.bts-badge-swimming {
  background: linear-gradient(135deg, #0ea5e9 0%, #38bdf8 100%);
  color: #082f49;
  white-space: nowrap;
  box-shadow: 0 0 10px rgba(56, 189, 248, 0.8);
}

@keyframes bts-mech-glow {
  0%, 100% {
    box-shadow: 0 0 8px rgba(168, 85, 247, 0.85), 0 0 14px rgba(249, 115, 22, 0.55);
  }
  50% {
    box-shadow: 0 0 14px rgba(249, 115, 22, 0.95), 0 0 22px rgba(168, 85, 247, 0.85);
  }
}

.bts-manifest-pill {
  display: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  padding: 6px 10px;
  border-radius: 12px;
  border: 3px solid #1b1f2a;
  background: rgba(15, 23, 42, 0.92);
  color: #f8fafc;
  box-shadow: 4px 4px 0 #1b1f2a;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.02em;
}

.bts-manifest-pill.visible {
  display: flex;
}

/* Servo-Tendril Beam / Multi-Arm / Quad Spider HUD Pill Bar */
.bts-servo-hud-bar {
  display: none;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
}

.bts-servo-hud-bar.visible {
  display: flex;
}

.bts-servo-pill-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.bts-servo-pill {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 10px;
  border: 2.5px solid #1b1f2a;
  box-shadow: 3px 3px 0 #1b1f2a;
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.02em;
  line-height: 1.15;
  white-space: nowrap;
}

.bts-servo-pill.visible {
  display: inline-flex;
}

.bts-servo-pill.beam-off {
  background: linear-gradient(180deg, #e2e8f0 0%, #cbd5e1 100%);
  color: #1e293b;
}

.bts-servo-pill.beam-tractor {
  background: linear-gradient(135deg, #083344 0%, #0e7490 55%, #06b6d4 100%);
  color: #ecfeff;
  border-color: #22d3ee;
  text-shadow: 1px 1px 0 #082f49;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 14px rgba(34, 211, 238, 0.85);
}

.bts-servo-pill.beam-tractor.is-aiming {
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 22px rgba(34, 211, 238, 1);
  animation: bts-hopper-pulse 0.5s ease-in-out infinite;
}

.bts-servo-pill.beam-laser {
  background: linear-gradient(135deg, #450a0a 0%, #dc2626 52%, #f97316 100%);
  color: #fff7ed;
  border-color: #fb923c;
  text-shadow: 1px 1px 0 #450a0a;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 14px rgba(249, 115, 22, 0.88);
}

.bts-servo-pill.beam-laser.is-aiming {
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 22px rgba(239, 68, 68, 1);
  animation: bts-hopper-pulse 0.45s ease-in-out infinite;
}

.bts-servo-pill.multi-arms {
  background: linear-gradient(180deg, #e0e7ff 0%, #c7d2fe 100%);
  color: #1e1b4b;
}

.bts-servo-pill.multi-arms.is-all {
  background: linear-gradient(135deg, #312e81 0%, #4f46e5 100%);
  color: #eef2ff;
  border-color: #818cf8;
  text-shadow: 1px 1px 0 #1e1b4b;
}

.bts-servo-pill.quad-jump {
  background: linear-gradient(135deg, #581c87 0%, #7c3aed 100%);
  color: #f5f3ff;
  border-color: #c084fc;
  text-shadow: 1px 1px 0 #2e1065;
}

.bts-servo-pill.quad-climbing {
  background: linear-gradient(135deg, #d946ef 0%, #f59e0b 100%);
  color: #ffffff;
  border-color: #fde047;
  text-shadow: 1.5px 1.5px 0 #3b0764;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 18px rgba(217, 70, 239, 0.95);
  animation: bts-hopper-pulse 0.45s ease-in-out infinite;
}

.bts-manifest-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
}

.bts-manifest-item.kind-kids {
  color: #fde047;
}

.bts-manifest-item.kind-patients {
  color: #67e8f9;
}

.bts-manifest-item.kind-locals {
  color: #fdba74;
}

.bts-manifest-item.kind-cops {
  color: #93c5fd;
}

.bts-manifest-item.kind-swimmers {
  color: #fb923c;
}

.bts-manifest-item.kind-taxi {
  color: #fde047;
}

.bts-manifest-item.kind-stranded-skiers {
  color: #fca5a5;
}

.bts-manifest-item.kind-vip-skiers {
  color: #67e8f9;
}

.bts-manifest-item.kind-roswell-aliens {
  color: #4ade80;
}

.bts-manifest-item.kind-hazmat-scientists {
  color: #fde047;
}

.bts-manifest-item.kind-conspiracy-nutters {
  color: #c084fc;
}

.bts-manifest-warn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1.5px solid #1b1f2a;
  font-size: 11px;
  font-weight: 900;
  white-space: nowrap;
}

.bts-manifest-warn.warn-injured {
  background: #f59e0b;
  color: #1b1f2a;
}

.bts-manifest-warn.warn-squished {
  background: #ef4444;
  color: #ffffff;
}

.bts-hopper-card {
  padding: 10px 12px;
  background: #ffffff;
}

.bts-chipper-pill {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 12px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(180deg, #e2e8f0 0%, #94a3b8 100%);
  color: #0f172a;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  box-shadow: 4px 4px 0 #1b1f2a;
  white-space: nowrap;
}

.bts-chipper-pill.visible {
  display: flex;
}

.bts-chipper-pill.active {
  background: linear-gradient(135deg, #f97316 0%, #facc15 50%, #ea580c 100%);
  color: #1b1f2a;
  border-color: #1b1f2a;
  animation: bts-chipper-pulse 0.52s ease-in-out infinite;
}

@keyframes bts-chipper-pulse {
  0%, 100% {
    filter: brightness(1);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 12px rgba(249, 115, 22, 0.85);
  }
  50% {
    filter: brightness(1.16);
    box-shadow: 4px 4px 0 #1b1f2a, 0 0 22px rgba(250, 204, 21, 0.98);
  }
}

.bts-jetpack-card {
  display: none;
  padding: 9px 12px;
  background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
  color: #f8fafc;
}

.bts-jetpack-card.visible {
  display: block;
}

.bts-jetpack-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #67e8f9;
}

.bts-jetpack-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #06b6d4 0%, #38bdf8 45%, #fb923c 80%, #fde047 100%);
  box-shadow: 0 0 10px rgba(56, 189, 248, 0.75);
  transition: width 0.06s linear;
}

.bts-hopper-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 900;
}

.bts-hopper-title {
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #334155;
}

.bts-hopper-pct {
  font-variant-numeric: tabular-nums;
}

.bts-hopper-fill {
  position: relative;
  z-index: 1;
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: #22c55e;
  transition: width 0.16s ease-out, background-color 0.2s ease;
}

.bts-hopper-fill.level-warn {
  background: #f59e0b;
}

.bts-hopper-fill.level-full {
  background: #ef4444;
  animation: bts-hopper-pulse 0.65s ease-in-out infinite;
}

.bts-hopper-floor {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: 2;
  width: 0%;
  background: repeating-linear-gradient(
    -45deg,
    rgba(15, 23, 42, 0.42),
    rgba(15, 23, 42, 0.42) 5px,
    rgba(15, 23, 42, 0.2) 5px,
    rgba(15, 23, 42, 0.2) 10px
  );
  border-right: 2.5px solid #1b1f2a;
  box-shadow: 1px 0 0 rgba(255, 255, 255, 0.65);
  transition: width 0.18s ease-out;
  pointer-events: none;
}

.bts-hopper-floor.empty {
  border-right-color: transparent;
  box-shadow: none;
}

@keyframes bts-hopper-pulse {
  0%, 100% { filter: brightness(1); }
  50% { filter: brightness(1.32); }
}

.bts-compact-alert {
  display: none;
  margin-top: 7px;
  padding: 4px 8px;
  border-radius: 8px;
  border: 2px solid #1b1f2a;
  background: #f59e0b;
  color: #1b1f2a;
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-align: center;
  animation: bts-hopper-pulse 0.65s ease-in-out infinite;
}

.bts-compact-alert.packed-solid {
  background: #ef4444;
  color: #ffffff;
}

.bts-compact-alert.visible {
  display: block;
}

/* Super Compactor Density Sub-Bar & Singularity Warnings */
.bts-density-wrap {
  display: none;
  margin-top: 8px;
  padding-top: 7px;
  border-top: 2px dashed rgba(27, 31, 42, 0.16);
}

.bts-density-wrap.visible {
  display: block;
}

.bts-density-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #4c1d95;
}

.bts-density-track {
  position: relative;
  height: 11px;
  width: 100%;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #0f172a;
  overflow: hidden;
}

.bts-density-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #06b6d4 0%, #22d3ee 100%);
  transition: width 0.16s ease-out, background 0.2s ease;
}

.bts-density-fill.tier-violet {
  background: linear-gradient(90deg, #6366f1 0%, #a855f7 100%);
  box-shadow: 0 0 8px rgba(168, 85, 247, 0.8);
}

.bts-density-fill.tier-magenta {
  background: linear-gradient(90deg, #a855f7 0%, #d946ef 55%, #f43f5e 100%);
  animation: bts-density-pulse 0.55s ease-in-out infinite;
}

@keyframes bts-density-pulse {
  0%, 100% {
    filter: brightness(1);
    box-shadow: 0 0 8px rgba(217, 70, 239, 0.8);
  }
  50% {
    filter: brightness(1.35);
    box-shadow: 0 0 16px rgba(244, 63, 94, 0.98);
  }
}

.bts-singularity-warn {
  display: none;
  margin-top: 6px;
  padding: 5px 8px;
  border-radius: 8px;
  border: 2px solid #1b1f2a;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.02em;
  text-align: center;
}

.bts-singularity-warn.visible {
  display: block;
}

.bts-singularity-warn.level-high {
  background: linear-gradient(90deg, #6d28d9 0%, #9333ea 100%);
  color: #f5f3ff;
  box-shadow: 0 0 12px rgba(168, 85, 247, 0.85);
}

.bts-singularity-warn.level-critical {
  color: #ffffff;
  text-shadow: 1px 1px 0 #1b1f2a;
  animation: bts-blackhole-flash 0.45s ease-in-out infinite;
}

/* End-of-Shift Summary Modal */
.bts-modal-backdrop {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: none;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.62);
  backdrop-filter: blur(4px);
  pointer-events: auto;
}

.bts-modal-backdrop.visible {
  display: flex;
}

.bts-modal-card {
  width: min(440px, 94vw);
  background: #fffbeb;
  border: 4px solid #1b1f2a;
  border-radius: 20px;
  box-shadow: 8px 8px 0 #1b1f2a;
  overflow: hidden;
  animation: bts-bubble-pop 0.24s cubic-bezier(0.2, 1.35, 0.4, 1) forwards;
}

.bts-modal-banner {
  padding: 16px 20px;
  background: linear-gradient(135deg, #f59e0b 0%, #ef4444 100%);
  border-bottom: 4px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
}

.bts-modal-title {
  margin: 0;
  font-size: 24px;
  font-weight: 900;
  letter-spacing: 0.03em;
  text-shadow: 2px 2px 0 #1b1f2a;
}

.bts-modal-rank {
  display: inline-block;
  margin-top: 8px;
  padding: 4px 14px;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: #fef08a;
  color: #1b1f2a;
  font-size: 13px;
  font-weight: 900;
  text-shadow: none;
}

.bts-modal-body {
  padding: 18px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.bts-receipt-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 2.5px solid #1b1f2a;
  background: #ffffff;
}

.bts-receipt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 14px;
  font-weight: 800;
}

.bts-receipt-row.penalty {
  color: #b91c1c;
  background: #fee2e2;
  padding: 6px 9px;
  border-radius: 8px;
  border: 2px solid #f87171;
}

.bts-receipt-row.total {
  margin-top: 4px;
  padding-top: 8px;
  border-top: 2px dashed #94a3b8;
  font-size: 19px;
  font-weight: 900;
  color: #15803d;
}

.bts-stats-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
}

.bts-stat-box {
  padding: 10px 6px;
  border-radius: 12px;
  border: 2.5px solid #1b1f2a;
  background: #f8fafc;
  text-align: center;
}

.bts-stat-val {
  font-size: 22px;
  font-weight: 900;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}

.bts-stat-lbl {
  margin-top: 3px;
  font-size: 10.5px;
  font-weight: 900;
  text-transform: uppercase;
  color: #475569;
}

.bts-modal-actions {
  display: flex;
  gap: 10px;
  margin-top: 4px;
}

.bts-btn {
  flex: 1;
  pointer-events: auto;
  cursor: pointer;
  padding: 12px 14px;
  border-radius: 12px;
  border: 3px solid #1b1f2a;
  box-shadow: 4px 4px 0 #1b1f2a;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.02em;
  transition: transform 0.08s ease, box-shadow 0.08s ease, filter 0.12s ease;
}

.bts-btn:hover {
  filter: brightness(1.06);
}

.bts-btn:active {
  transform: translate(2px, 2px);
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-btn-chaos {
  background: #fb923c;
  color: #1b1f2a;
}

.bts-btn-restart {
  background: #4ade80;
  color: #052e16;
}

/* Tip Zone Dump Summary Modal */
.bts-tip-card {
  width: min(500px, 94vw);
}

.bts-tip-banner {
  padding: 16px 20px;
  background: linear-gradient(135deg, #16a34a 0%, #22c55e 52%, #eab308 100%);
  border-bottom: 4px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
}

.bts-tip-subtitle {
  display: inline-block;
  margin-top: 7px;
  padding: 3px 12px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: rgba(255, 255, 255, 0.94);
  color: #14532d;
  font-size: 12px;
  font-weight: 900;
  text-shadow: none;
}

.bts-tip-progress-card {
  padding: 14px 16px;
  border-radius: 14px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(180deg, #ffffff 0%, #f0fdf4 100%);
  box-shadow: 3px 3px 0 #1b1f2a;
  text-align: center;
}

.bts-tip-bins-title {
  font-size: 24px;
  font-weight: 900;
  letter-spacing: 0.02em;
  color: #1b1f2a;
  font-variant-numeric: tabular-nums;
  margin-bottom: 10px;
}

.bts-tip-progress-track {
  position: relative;
  height: 24px;
  width: 100%;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: #e2e8f0;
  overflow: hidden;
}

.bts-tip-progress-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f97316 0%, #facc15 45%, #22c55e 100%);
  transition: width 0.25s ease-out;
}

.bts-tip-progress-pct {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 900;
  color: #1b1f2a;
  text-shadow: 0 0 4px rgba(255, 255, 255, 0.95);
  font-variant-numeric: tabular-nums;
}

.bts-tip-pay-note {
  padding: 8px 12px;
  border-radius: 10px;
  border: 2.5px solid #1b1f2a;
  font-size: 12.5px;
  font-weight: 900;
  text-align: center;
}

.bts-tip-pay-note.note-warn {
  background: #fef3c7;
  color: #92400e;
}

.bts-tip-pay-note.note-zero {
  background: #fee2e2;
  color: #991b1b;
}

.bts-tip-pay-note.note-full {
  background: #dcfce7;
  color: #166534;
}

.bts-tip-night-banner {
  display: none;
  padding: 10px 14px;
  border-radius: 12px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(135deg, #1e1b4b 0%, #312e81 65%, #7c2d12 100%);
  color: #fef08a;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.02em;
  text-align: center;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-tip-night-banner.visible {
  display: block;
}

.bts-tip-actions {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin-top: 2px;
}

.bts-btn-primary-green {
  background: linear-gradient(180deg, #4ade80 0%, #22c55e 100%);
  color: #052e16;
  font-size: 15px;
  padding: 13px 16px;
}

.bts-btn-primary-gold {
  background: linear-gradient(135deg, #fde047 0%, #4ade80 100%);
  color: #052e16;
  font-size: 15.5px;
  padding: 13px 16px;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 16px rgba(250, 204, 21, 0.7);
}

.bts-btn-muted {
  background: #e2e8f0;
  color: #334155;
  font-size: 13px;
  padding: 10px 14px;
}

/* End-of-Shift Paycheck & Report Card Modal */
.bts-paycheck-card {
  width: min(580px, 95vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: #fffbeb;
  border: 4px solid #1b1f2a;
  border-radius: 20px;
  box-shadow: 8px 8px 0 #1b1f2a;
  overflow: hidden;
  pointer-events: auto;
  animation: bts-bubble-pop 0.24s cubic-bezier(0.2, 1.35, 0.4, 1) forwards;
}

.bts-paycheck-banner {
  padding: 16px 20px;
  background: linear-gradient(135deg, #15803d 0%, #16a34a 52%, #eab308 100%);
  border-bottom: 4px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
  flex-shrink: 0;
}

.bts-paycheck-body {
  padding: 16px 18px;
  overflow-y: auto;
  flex: 1 1 auto;
  min-height: 0;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.bts-paycheck-depot-tip {
  padding: 8px 12px;
  border-radius: 10px;
  border: 2px dashed #0284c7;
  background: #e0f2fe;
  color: #0c4a6e;
  font-size: 12px;
  font-weight: 800;
  text-align: center;
}

/* Council Depot Workshop & Repairs Modal */
.bts-depot-card {
  width: min(880px, 96vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: #fffbeb;
  border: 4px solid #1b1f2a;
  border-radius: 20px;
  box-shadow: 8px 8px 0 #1b1f2a;
  overflow: hidden;
  pointer-events: auto;
  animation: bts-bubble-pop 0.24s cubic-bezier(0.2, 1.35, 0.4, 1) forwards;
}

.bts-depot-banner {
  padding: 14px 20px;
  background: linear-gradient(135deg, #0f172a 0%, #1d4ed8 58%, #0284c7 100%);
  border-bottom: 4px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
  flex-shrink: 0;
}

/* Depot Tab Bar (Truck Upgrades | Driver Wardrobe) */
.bts-depot-tabs {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 10px 18px;
  background: #fef3c7;
  border-bottom: 3px solid #1b1f2a;
  flex-shrink: 0;
}

.bts-depot-tab-btn {
  flex: 1 1 0;
  max-width: 280px;
  pointer-events: auto;
  cursor: pointer;
  padding: 9px 16px;
  border-radius: 12px;
  border: 3px solid #1b1f2a;
  background: #ffffff;
  color: #334155;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
  box-shadow: 3px 3px 0 #1b1f2a;
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.14s ease, color 0.14s ease;
}

.bts-depot-tab-btn:hover {
  background: #fef9c3;
  color: #0f172a;
}

.bts-depot-tab-btn.active {
  background: linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #0f172a;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 12px rgba(37, 99, 235, 0.45);
}

.bts-depot-tab-btn.wardrobe-tab.active {
  background: linear-gradient(135deg, #10b981 0%, #0d9488 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #042f2e;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 12px rgba(16, 185, 129, 0.5);
}

.bts-depot-pane {
  display: block;
}

.bts-depot-pane.hidden {
  display: none;
}

/* Wardrobe / Outfit Cards (shared by Depot Wardrobe tab & Standalone Change Room modal) */
.bts-outfit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(235px, 1fr));
  gap: 12px;
}

.bts-outfit-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 9px;
  padding: 12px 13px;
  border-radius: 14px;
  border: 3px solid #1b1f2a;
  background: #ffffff;
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-outfit-card.is-owned {
  background: linear-gradient(180deg, #f0fdfa 0%, #e6fffa 100%);
}

.bts-outfit-card.is-equipped {
  background: linear-gradient(180deg, #fefce8 0%, #fef08a 100%);
  border-color: #16a34a;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(34, 197, 94, 0.42);
}

.bts-outfit-top {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.bts-outfit-icon {
  width: 42px;
  height: 42px;
  flex-shrink: 0;
  border-radius: 11px;
  border: 2.5px solid #1b1f2a;
  background: #f1f5f9;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
}

.bts-outfit-title-wrap {
  min-width: 0;
  flex: 1;
}

.bts-outfit-name {
  font-size: 14px;
  font-weight: 900;
  color: #1b1f2a;
  line-height: 1.2;
}

.bts-outfit-badges {
  margin-top: 4px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.bts-outfit-type-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.bts-outfit-type-badge.functional {
  background: linear-gradient(135deg, #fde047 0%, #4ade80 100%);
  color: #052e16;
}

.bts-outfit-type-badge.cosmetic {
  background: linear-gradient(180deg, #e0e7ff 0%, #c7d2fe 100%);
  color: #312e81;
}

.bts-outfit-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #f8fafc;
  color: #334155;
  font-size: 10.5px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}

.bts-outfit-card.is-equipped .bts-outfit-status-pill {
  background: #22c55e;
  color: #ffffff;
}

.bts-outfit-card.is-owned .bts-outfit-status-pill {
  background: #ccfbf1;
  color: #115e59;
}

.bts-outfit-perks {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.bts-outfit-perk-chip {
  padding: 2px 7px;
  border-radius: 7px;
  border: 1.5px solid #166534;
  background: #dcfce7;
  color: #14532d;
  font-size: 10.5px;
  font-weight: 900;
}

.bts-outfit-perk-chip.perk-con {
  border-color: #9a3412;
  background: #ffedd5;
  color: #7c2d12;
}

.bts-outfit-desc {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.32;
  color: #334155;
}

.bts-outfit-action-btn {
  width: 100%;
  pointer-events: auto;
  cursor: pointer;
  padding: 9px 12px;
  border-radius: 10px;
  border: 3px solid #1b1f2a;
  box-shadow: 3px 3px 0 #1b1f2a;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.02em;
  transition: transform 0.08s ease, box-shadow 0.08s ease, filter 0.12s ease;
}

.bts-outfit-action-btn.is-buy {
  background: linear-gradient(180deg, #4ade80 0%, #22c55e 100%);
  color: #052e16;
}

.bts-outfit-action-btn.is-equip {
  background: linear-gradient(180deg, #38bdf8 0%, #0284c7 100%);
  color: #ffffff;
  text-shadow: 1px 1px 0 #082f49;
}

.bts-outfit-action-btn.is-equipped {
  background: #fde047;
  color: #713f12;
  cursor: default;
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-outfit-action-btn.is-unaffordable {
  background: #e2e8f0;
  color: #64748b;
  opacity: 0.78;
  cursor: not-allowed;
  box-shadow: 2px 2px 0 #475569;
}

.bts-outfit-action-btn:hover:not(.is-unaffordable):not(.is-equipped) {
  filter: brightness(1.06);
}

.bts-outfit-action-btn:active:not(.is-unaffordable):not(.is-equipped) {
  transform: translate(2px, 2px);
  box-shadow: 1px 1px 0 #1b1f2a;
}

/* Standalone Change Room Outfit Modal */
.bts-wardrobe-card {
  width: min(860px, 95vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: #fffbeb;
  border: 4px solid #1b1f2a;
  border-radius: 20px;
  box-shadow: 8px 8px 0 #1b1f2a;
  overflow: hidden;
  pointer-events: auto;
  animation: bts-bubble-pop 0.24s cubic-bezier(0.2, 1.35, 0.4, 1) forwards;
}

.bts-wardrobe-banner {
  padding: 14px 20px;
  background: linear-gradient(135deg, #042f2e 0%, #0f766e 55%, #0284c7 100%);
  border-bottom: 4px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
  flex-shrink: 0;
}

.bts-wardrobe-equipped-pill {
  padding: 6px 14px;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: #fef08a;
  color: #1b1f2a;
  font-size: 13px;
  font-weight: 900;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-depot-repair-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  padding: 12px 15px;
  border-radius: 14px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-depot-repair-left {
  flex: 1 1 260px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bts-depot-repair-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  font-weight: 900;
  color: #0f172a;
}

.bts-depot-repair-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.bts-depot-repair-btn {
  pointer-events: auto;
  cursor: pointer;
  padding: 10px 16px;
  border-radius: 11px;
  border: 3px solid #1b1f2a;
  box-shadow: 3px 3px 0 #1b1f2a;
  background: linear-gradient(180deg, #fde047 0%, #f59e0b 100%);
  color: #1b1f2a;
  font-size: 13.5px;
  font-weight: 900;
  transition: transform 0.08s ease, box-shadow 0.08s ease, filter 0.12s ease;
}

.bts-depot-repair-btn:hover:not(:disabled):not(.is-unaffordable) {
  filter: brightness(1.06);
}

.bts-depot-repair-btn:active:not(:disabled):not(.is-unaffordable) {
  transform: translate(2px, 2px);
  box-shadow: 1px 1px 0 #1b1f2a;
}

.bts-depot-repair-btn:disabled,
.bts-depot-repair-btn.is-unaffordable {
  background: #e2e8f0;
  color: #64748b;
  opacity: 0.72;
  cursor: not-allowed;
  box-shadow: 2px 2px 0 #475569;
}

.bts-depot-mint-badge {
  display: none;
  padding: 8px 14px;
  border-radius: 999px;
  border: 2.5px solid #166534;
  background: linear-gradient(180deg, #dcfce7 0%, #86efac 100%);
  color: #14532d;
  font-size: 13px;
  font-weight: 900;
  white-space: nowrap;
}

.bts-depot-mint-badge.visible {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.bts-depot-bins-note {
  font-size: 12.5px;
  font-weight: 900;
  color: #475569;
}

.bts-depot-bins-note.curfew {
  color: #b91c1c;
}

.bts-btn-depot-road {
  flex: 0 0 auto;
  background: linear-gradient(180deg, #38bdf8 0%, #0284c7 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #082f49;
  font-size: 14.5px;
  padding: 11px 16px;
}

.bts-btn-depot-end {
  flex: 0 0 auto;
  background: linear-gradient(180deg, #ffffff 0%, #e2e8f0 100%);
  color: #1b1f2a;
  font-size: 14.5px;
  padding: 11px 16px;
}

.bts-btn-depot-end.highlighted {
  background: linear-gradient(135deg, #4ade80 0%, #16a34a 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #052e16;
  box-shadow: 4px 4px 0 #1b1f2a, 0 0 14px rgba(34, 197, 94, 0.72);
}

/* Between-Shifts Garage & Upgrade Shop Modal (Shared Upgrade Card Styles) */
.bts-shop-card {
  width: min(820px, 95vw);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  background: #fffbeb;
  border: 4px solid #1b1f2a;
  border-radius: 20px;
  box-shadow: 8px 8px 0 #1b1f2a;
  overflow: hidden;
  pointer-events: auto;
  animation: bts-bubble-pop 0.24s cubic-bezier(0.2, 1.35, 0.4, 1) forwards;
}

.bts-shop-banner {
  padding: 15px 20px;
  background: linear-gradient(135deg, #1e293b 0%, #0f172a 60%, #1e3a8a 100%);
  border-bottom: 4px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
  flex-shrink: 0;
}

.bts-shop-title {
  margin: 0;
  font-size: 21px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-shadow: 2px 2px 0 #020617;
}

.bts-shop-meta-row {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.bts-shop-bank-pill {
  padding: 6px 16px;
  border-radius: 999px;
  border: 3px solid #1b1f2a;
  background: linear-gradient(180deg, #86efac 0%, #22c55e 100%);
  color: #052e16;
  font-size: 17px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-shop-earned-pill {
  padding: 6px 14px;
  border-radius: 999px;
  border: 2.5px solid #1b1f2a;
  background: #fef08a;
  color: #1b1f2a;
  font-size: 13px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-shop-body,
.bts-depot-body {
  padding: 16px 18px;
  overflow-y: auto;
  flex: 1 1 auto;
  min-height: 0;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  -webkit-overflow-scrolling: touch;
  pointer-events: auto;
}

.bts-shop-body::-webkit-scrollbar,
.bts-depot-body::-webkit-scrollbar,
.bts-paycheck-body::-webkit-scrollbar {
  width: 10px;
}

.bts-shop-body::-webkit-scrollbar-track,
.bts-depot-body::-webkit-scrollbar-track,
.bts-paycheck-body::-webkit-scrollbar-track {
  background: rgba(15, 23, 42, 0.08);
  border-radius: 999px;
}

.bts-shop-body::-webkit-scrollbar-thumb,
.bts-depot-body::-webkit-scrollbar-thumb,
.bts-paycheck-body::-webkit-scrollbar-thumb {
  background: #64748b;
  border-radius: 999px;
  border: 2px solid #fffbeb;
}

.bts-shop-body::-webkit-scrollbar-thumb:hover,
.bts-depot-body::-webkit-scrollbar-thumb:hover,
.bts-paycheck-body::-webkit-scrollbar-thumb:hover {
  background: #334155;
}

.bts-shop-grid,
.bts-depot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 12px;
}

.bts-upgrade-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 13px;
  border-radius: 14px;
  border: 3px solid #1b1f2a;
  background: #ffffff;
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-upgrade-card.is-maxed {
  background: linear-gradient(180deg, #fefce8 0%, #fef9c3 100%);
}

.bts-upgrade-card.is-locked {
  background: linear-gradient(180deg, #f5f3ff 0%, #ede9fe 100%);
  border-color: #6d28d9;
}

.bts-upgrade-top {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.bts-upgrade-icon {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 11px;
  border: 2.5px solid #1b1f2a;
  background: #f1f5f9;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 21px;
}

.bts-upgrade-title-wrap {
  min-width: 0;
  flex: 1;
}

.bts-upgrade-name {
  font-size: 14px;
  font-weight: 900;
  color: #1b1f2a;
  line-height: 1.2;
}

.bts-upgrade-pips {
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 13px;
  line-height: 1;
}

.bts-upgrade-pip {
  color: #cbd5e1;
}

.bts-upgrade-pip.filled {
  color: #16a34a;
}

.bts-upgrade-desc {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.32;
  color: #334155;
}

.bts-upgrade-next {
  padding: 5px 8px;
  border-radius: 8px;
  border: 2px solid rgba(27, 31, 42, 0.2);
  background: #f8fafc;
  font-size: 11.5px;
  font-weight: 900;
  color: #0f172a;
}

.bts-upgrade-card.is-maxed .bts-upgrade-next {
  background: #dcfce7;
  border-color: #166534;
  color: #14532d;
}

.bts-upgrade-card.is-locked .bts-upgrade-next {
  background: #ede9fe;
  border-color: #7c3aed;
  color: #4c1d95;
}

.bts-upgrade-buy-btn {
  width: 100%;
  pointer-events: auto;
  cursor: pointer;
  padding: 9px 12px;
  border-radius: 10px;
  border: 3px solid #1b1f2a;
  box-shadow: 3px 3px 0 #1b1f2a;
  background: linear-gradient(180deg, #4ade80 0%, #22c55e 100%);
  color: #052e16;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.02em;
  transition: transform 0.08s ease, box-shadow 0.08s ease, filter 0.12s ease;
}

.bts-upgrade-buy-btn:hover:not(:disabled):not(.is-unaffordable):not(.is-locked):not(.is-maxed) {
  filter: brightness(1.06);
}

.bts-upgrade-buy-btn:active:not(:disabled):not(.is-unaffordable):not(.is-locked):not(.is-maxed) {
  transform: translate(2px, 2px);
  box-shadow: 1px 1px 0 #1b1f2a;
}

.bts-upgrade-buy-btn.is-dimmed,
.bts-upgrade-buy-btn.is-unaffordable {
  background: #e2e8f0;
  color: #64748b;
  opacity: 0.78;
  cursor: not-allowed;
  box-shadow: 2px 2px 0 #475569;
}

.bts-upgrade-buy-btn.is-locked {
  background: linear-gradient(135deg, #312e81 0%, #581c87 100%);
  color: #e9d5ff;
  border-color: #7c3aed;
  cursor: not-allowed;
  box-shadow: 2px 2px 0 #1e1b4b, 0 0 10px rgba(139, 92, 246, 0.35);
}

.bts-upgrade-buy-btn.is-verified {
  background: linear-gradient(135deg, #22d3ee 0%, #22c55e 100%);
  color: #052e16;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 12px rgba(34, 211, 238, 0.55);
}

.bts-upgrade-buy-btn.is-maxed {
  background: #fde047;
  color: #713f12;
  cursor: default;
  box-shadow: 2px 2px 0 #1b1f2a;
}

.bts-shop-footer {
  padding: 13px 18px;
  border-top: 3px solid #1b1f2a;
  background: #fef3c7;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-shrink: 0;
}

.bts-shop-footer-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.bts-shop-footer-right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.bts-autosave-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 2px solid #16a34a;
  background: #dcfce7;
  color: #166534;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.bts-btn-main-menu {
  flex: 0 0 auto;
  background: linear-gradient(180deg, #ffffff 0%, #e2e8f0 100%);
  color: #1b1f2a;
  padding: 11px 15px;
  font-size: 14px;
}

.bts-btn-reset {
  flex: 0 0 auto;
  background: #fecaca;
  color: #7f1d1d;
  padding: 10px 14px;
  font-size: 13px;
}

.bts-btn-next-shift {
  flex: 0 0 auto;
  background: linear-gradient(180deg, #4ade80 0%, #16a34a 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
  font-size: 15.5px;
  padding: 12px 18px;
}

/* In-Game Pause Menu Modal (Two-Column Layout + Huge Interactive Neighbourhood Map) */
.bts-pause-card {
  width: min(1160px, 95vw);
  max-height: 92vh;
  display: flex;
  flex-direction: column;
}

.bts-pause-banner {
  padding: 14px 20px;
  background: linear-gradient(135deg, #1e293b 0%, #0f172a 60%, #1d4ed8 100%);
  border-bottom: 4px solid #1b1f2a;
  color: #ffffff;
  text-align: center;
  flex-shrink: 0;
}

.bts-pause-subtitle {
  display: inline-block;
  margin-top: 6px;
  padding: 3px 12px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #fef08a;
  color: #1b1f2a;
  font-size: 11.5px;
  font-weight: 900;
  text-shadow: none;
}

.bts-pause-layout {
  display: grid;
  grid-template-columns: 260px 1fr;
  gap: 18px;
  align-items: start;
  padding: 16px 20px 20px;
  overflow-y: auto;
  min-height: 0;
  overscroll-behavior: contain;
}

@media (max-width: 820px) {
  .bts-pause-layout {
    grid-template-columns: 1fr;
  }
}

.bts-pause-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bts-btn-pause-option {
  background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
  color: #1b1f2a;
  font-size: 13.5px;
  padding: 11px 12px;
}

.bts-pause-map-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 14px;
  border: 3px solid #1b1f2a;
  background: #0f172a;
  color: #f8fafc;
  box-shadow: 4px 4px 0 #1b1f2a;
}

.bts-pause-map-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #fde047;
}

.bts-pause-map-bins {
  padding: 3px 10px;
  border-radius: 999px;
  background: #1e293b;
  border: 1.5px solid #4ade80;
  color: #86efac;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.bts-pause-map-canvas {
  display: block;
  width: 100%;
  max-width: 820px;
  height: auto;
  aspect-ratio: 700 / 560;
  margin: 0 auto;
  border-radius: 10px;
  border: 2.5px solid #334155;
  background: #1e293b;
  cursor: crosshair;
}

.bts-pause-map-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 6px 10px;
  border-radius: 10px;
  background: rgba(30, 41, 59, 0.85);
  border: 1.5px solid rgba(56, 189, 248, 0.35);
}

.bts-pause-map-hint {
  font-size: 11.5px;
  font-weight: 800;
  color: #bae6fd;
  letter-spacing: 0.01em;
}

.bts-btn-clear-waypoint {
  pointer-events: auto;
  cursor: pointer;
  padding: 5px 11px;
  border-radius: 8px;
  border: 2px solid #1b1f2a;
  background: linear-gradient(180deg, #fecaca 0%, #f87171 100%);
  color: #7f1d1d;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 900;
  box-shadow: 2px 2px 0 #1b1f2a;
  white-space: nowrap;
  transition: transform 0.08s ease, opacity 0.15s ease, filter 0.12s ease;
}

.bts-btn-clear-waypoint:hover:not(:disabled) {
  filter: brightness(1.06);
}

.bts-btn-clear-waypoint:active:not(:disabled) {
  transform: translate(1px, 1px);
  box-shadow: 1px 1px 0 #1b1f2a;
}

.bts-btn-clear-waypoint:disabled {
  background: #334155;
  color: #94a3b8;
  border-color: #475569;
  opacity: 0.65;
  cursor: not-allowed;
  box-shadow: none;
}

.bts-pause-map-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px 12px;
  padding-top: 4px;
  border-top: 1.5px solid rgba(148, 163, 184, 0.25);
  font-size: 11px;
  font-weight: 800;
  color: #e2e8f0;
}

.bts-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.bts-legend-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 999px;
  border: 1.5px solid #ffffff;
}

.bts-neighborhood-card.locked {
  opacity: 0.62;
  background: #f1f5f9;
  cursor: not-allowed;
}

/* Garage Status Banners & Neighbourhood Picker */
.bts-shop-banner-alert {
  display: none;
  margin-bottom: 12px;
  padding: 10px 14px;
  border-radius: 12px;
  border: 3px solid #1b1f2a;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.02em;
  text-align: center;
  box-shadow: 3px 3px 0 #1b1f2a;
}

.bts-shop-banner-alert.visible {
  display: block;
}

.bts-shop-banner-alert.arrested {
  background: linear-gradient(135deg, #dc2626 0%, #ef4444 100%);
  color: #ffffff;
  text-shadow: 1.5px 1.5px 0 #1b1f2a;
}

.bts-shop-banner-alert.unlocked {
  background: linear-gradient(135deg, #fde047 0%, #fbbf24 55%, #f59e0b 100%);
  color: #451a03;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 16px rgba(250, 204, 21, 0.72);
}

.bts-neighborhood-section {
  display: none;
  padding: 12px 18px 13px;
  border-top: 3px solid #1b1f2a;
  background: #fef9c3;
  flex-shrink: 0;
}

.bts-neighborhood-section.visible {
  display: block;
}

.bts-neighborhood-heading {
  font-size: 11.5px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: #713f12;
  margin-bottom: 8px;
}

.bts-neighborhood-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 10px;
}

.bts-neighborhood-card {
  pointer-events: auto;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border-radius: 13px;
  border: 3px solid #1b1f2a;
  background: #ffffff;
  color: #1b1f2a;
  text-align: left;
  box-shadow: 3px 3px 0 #1b1f2a;
  transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.14s ease;
}

.bts-neighborhood-card:hover:not(:disabled) {
  background: #f0fdf4;
}

.bts-neighborhood-card.selected {
  background: linear-gradient(180deg, #dcfce7 0%, #bbf7d0 100%);
  border-color: #15803d;
  box-shadow: 3px 3px 0 #1b1f2a, 0 0 12px rgba(34, 197, 94, 0.55);
}

.bts-neighborhood-badge {
  font-size: 24px;
  line-height: 1;
  flex-shrink: 0;
}

.bts-neighborhood-info {
  min-width: 0;
  flex: 1;
}

.bts-neighborhood-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.bts-neighborhood-name {
  font-size: 13.5px;
  font-weight: 900;
  color: #1b1f2a;
}

.bts-neighborhood-active-tag {
  display: none;
  padding: 2px 7px;
  border-radius: 999px;
  border: 2px solid #1b1f2a;
  background: #22c55e;
  color: #052e16;
  font-size: 10px;
  font-weight: 900;
  white-space: nowrap;
}

.bts-neighborhood-card.selected .bts-neighborhood-active-tag {
  display: inline-block;
}

.bts-neighborhood-sub {
  margin-top: 2px;
  font-size: 11px;
  font-weight: 700;
  color: #475569;
  line-height: 1.25;
}

.bts-neighborhood-card.locked {
  cursor: not-allowed;
  background: #e2e8f0;
  border-color: #64748b;
  color: #64748b;
  opacity: 0.82;
  box-shadow: 2px 2px 0 #475569;
}

.bts-neighborhood-card.locked .bts-neighborhood-active-tag {
  background: #94a3b8;
  border-color: #475569;
  color: #f8fafc;
}

.bts-neighborhood-lock-note {
  display: none;
  margin-top: 3px;
  font-size: 11px;
  font-weight: 900;
  color: #9a3412;
}

.bts-neighborhood-lock-note.visible {
  display: block;
}

/* Crisp High-Contrast Gamepad / Keyboard Modal Focus Ring */
.bts-gp-focus {
  outline: 4px solid #facc15 !important;
  outline-offset: 2px;
  box-shadow: 0 0 0 4px #1b1f2a, 0 0 18px 4px rgba(250, 204, 21, 0.95) !important;
  transform: scale(1.03);
  position: relative;
  z-index: 2;
}
`;

export class HudOverlay {
  private readonly rootElement: HTMLElement;
  private readonly callbacks: HudCallbacks;
  private readonly container: HTMLDivElement;

  // Speech bubbles & 3D floating world popups
  private readonly bubbleLayer: HTMLDivElement;
  private readonly bubbleEntries = new Map<string, BubbleDomEntry>();
  private readonly popupLayer: HTMLDivElement;
  private readonly popupEntries = new Map<string, PopupDomEntry>();
  private readonly projVec = new THREE.Vector3();

  // Top-left elements
  private readonly cashValueEl: HTMLSpanElement;
  private readonly debtBadgeEl: HTMLDivElement;
  private readonly clockPillEl: HTMLDivElement;
  private lastClockSig = '';
  private readonly muteBtn: HTMLButtonElement;
  private readonly menuBtn: HTMLButtonElement;
  private readonly fpsPillEl: HTMLDivElement;
  private readonly menaceRankEl: HTMLSpanElement;
  private readonly menaceFillEl: HTMLDivElement;
  private readonly menacePctEl: HTMLSpanElement;
  private readonly truckHpCardEl: HTMLDivElement;
  private readonly truckHpLabelEl: HTMLSpanElement;
  private readonly truckHpValEl: HTMLSpanElement;
  private readonly truckHpHintEl: HTMLSpanElement;
  private readonly truckHpFillEl: HTMLDivElement;
  private readonly healthRowEl: HTMLDivElement;
  private readonly healthValEl: HTMLSpanElement;
  private readonly healthFillEl: HTMLDivElement;
  private readonly staminaCardEl: HTMLDivElement;
  private readonly staminaValEl: HTMLSpanElement;
  private readonly staminaFillEl: HTMLDivElement;
  private readonly hiddenBadgeEl: HTMLDivElement;

  // Top-center elements
  private readonly audioBannerEl: HTMLDivElement;
  private readonly drivingBannerEl: HTMLDivElement;
  private readonly interiorBannerEl: HTMLDivElement;
  private readonly interiorFadeEl: HTMLDivElement;
  private readonly drunkOverlayEl: HTMLDivElement;
  private readonly radiationOverlayEl: HTMLDivElement;
  private readonly radiationGrainCanvas: HTMLCanvasElement;
  private readonly radiationGrainCtx: CanvasRenderingContext2D | null;
  private readonly radiationGrainImageData: ImageData | null;
  private readonly radiationGrainPixels: Uint32Array | null;
  private readonly drunkPillEl: HTMLDivElement;
  private readonly radiationPillEl: HTMLDivElement;
  private readonly activityPillEl: HTMLDivElement;
  private readonly skiLiftBannerEl: HTMLDivElement;
  private readonly ufoBannerEl: HTMLDivElement;
  private readonly iceBannerEl: HTMLDivElement;
  private readonly blackHoleBannerEl: HTMLDivElement;
  private readonly witnessBannerEl: HTMLDivElement;
  private readonly policeBannerEl: HTMLDivElement;
  private readonly arrestCardEl: HTMLDivElement;
  private readonly arrestTitleEl: HTMLDivElement;
  private readonly arrestFillEl: HTMLDivElement;
  private readonly arrestPctEl: HTMLSpanElement;
  private readonly comboCardEl: HTMLDivElement;
  private readonly comboTitleEl: HTMLSpanElement;
  private readonly comboSpiceEl: HTMLSpanElement;
  private readonly comboFillEl: HTMLDivElement;
  private readonly toastStackEl: HTMLDivElement;

  // Top-right checklist elements
  private readonly clipboardEl: HTMLDivElement;
  private readonly checklistToggleLabelEl: HTMLSpanElement;
  private readonly checklistBodyEl: HTMLDivElement;

  // Bottom-left elements
  private readonly minimapCardEl: HTMLDivElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private readonly gamepadPillEl: HTMLDivElement;
  private readonly radioDropPillEl: HTMLDivElement;
  private readonly controlsStripEl: HTMLDivElement;

  // Bottom-center bribe + secondary prompts + context prompt
  private readonly bribePromptEl: HTMLDivElement;
  private readonly changeRoomPromptEl: HTMLDivElement;
  private readonly wheelBinPromptEl: HTMLDivElement;
  private readonly contextPromptEl: HTMLDivElement;

  // Bottom-right elements
  private readonly speedNumEl: HTMLSpanElement;
  private readonly revBadgeEl: HTMLSpanElement;
  private readonly armCamBadgeEl: HTMLSpanElement;
  private readonly mechBadgeEl: HTMLSpanElement;
  private readonly submergedBadgeEl: HTMLSpanElement;
  private readonly swimmingBadgeEl: HTMLSpanElement;
  private readonly boostCardEl: HTMLDivElement;
  private readonly boostLabelEl: HTMLSpanElement;
  private readonly boostPctEl: HTMLSpanElement;
  private readonly boostFillEl: HTMLDivElement;
  private readonly jetpackCardEl: HTMLDivElement;
  private readonly jetpackLabelEl: HTMLSpanElement;
  private readonly jetpackPctEl: HTMLSpanElement;
  private readonly jetpackFillEl: HTMLDivElement;
  private readonly servoHudBarEl: HTMLDivElement;
  private readonly servoBeamPillEl: HTMLDivElement;
  private readonly servoMultiPillEl: HTMLDivElement;
  private readonly servoQuadPillEl: HTMLDivElement;
  private readonly manifestPillEl: HTMLDivElement;
  private readonly chipperPillEl: HTMLDivElement;
  private readonly hopperPctEl: HTMLSpanElement;
  private readonly hopperFillEl: HTMLDivElement;
  private readonly hopperFloorEl: HTMLDivElement;
  private readonly densityWrapEl: HTMLDivElement;
  private readonly densityValEl: HTMLSpanElement;
  private readonly densityFillEl: HTMLDivElement;
  private readonly singularityWarnEl: HTMLDivElement;
  private readonly compactAlertEl: HTMLDivElement;

  // End-of-shift modal elements
  private readonly modalBackdropEl: HTMLDivElement;
  private readonly modalRankEl: HTMLSpanElement;
  private readonly modalOfficialPayEl: HTMLSpanElement;
  private readonly modalMischiefBonusEl: HTMLSpanElement;
  private readonly modalTotalPayEl: HTMLSpanElement;
  private readonly modalBinsEl: HTMLDivElement;
  private readonly modalLocalsEl: HTMLDivElement;
  private readonly modalPropsEl: HTMLDivElement;
  private readonly modalStructuresEl: HTMLDivElement;
  private readonly summaryChaosBtn: HTMLButtonElement;

  // Tip Zone Dump Summary modal elements
  private readonly tipBackdropEl: HTMLDivElement;
  private readonly tipSubtitleEl: HTMLSpanElement;
  private readonly tipNightBannerEl: HTMLDivElement;
  private readonly tipBinsTitleEl: HTMLDivElement;
  private readonly tipProgressFillEl: HTMLDivElement;
  private readonly tipProgressPctEl: HTMLSpanElement;
  private readonly tipProjectedPayEl: HTMLSpanElement;
  private readonly tipFullPayEl: HTMLSpanElement;
  private readonly tipSideJobRowEl: HTMLDivElement;
  private readonly tipSideJobPayEl: HTMLSpanElement;
  private readonly tipPayNoteEl: HTMLDivElement;
  private readonly tipPrimaryBtn: HTMLButtonElement;
  private readonly tipSecondaryBtn: HTMLButtonElement;
  private currentTipAllBins = false;
  private currentTipClosedForNight = false;

  // End-of-Shift Paycheck & Report Card modal elements (upgradeShopModal)
  private readonly shopBackdropEl: HTMLDivElement;
  private readonly shopTitleEl: HTMLHeadingElement;
  private readonly shopBankCashEl: HTMLSpanElement;
  private readonly shopEarnedEl: HTMLSpanElement;
  private readonly shopDebtPillEl: HTMLSpanElement;
  private readonly shopArrestedBannerEl: HTMLDivElement;
  private readonly shopUnlockBannerEl: HTMLDivElement;
  private readonly shopBinsTitleEl: HTMLDivElement;
  private readonly shopBinsFillEl: HTMLDivElement;
  private readonly shopBinsPctEl: HTMLSpanElement;
  private readonly shopBaseEarningsLabelEl: HTMLSpanElement;
  private readonly shopBaseEarningsEl: HTMLSpanElement;
  private readonly shopJailFineRowEl: HTMLDivElement;
  private readonly shopJailFineValEl: HTMLSpanElement;
  private readonly shopPenaltyRowEl: HTMLDivElement;
  private readonly shopPenaltyLabelEl: HTMLSpanElement;
  private readonly shopPenaltyValEl: HTMLSpanElement;
  private readonly shopDebtPaidRowEl: HTMLDivElement;
  private readonly shopDebtPaidLabelEl: HTMLSpanElement;
  private readonly shopDebtPaidValEl: HTMLSpanElement;
  private readonly shopBankDebtAutoPayRowEl: HTMLDivElement;
  private readonly shopBankDebtAutoPayValEl: HTMLSpanElement;
  private readonly shopDebtInterestRowEl: HTMLDivElement;
  private readonly shopDebtInterestValEl: HTMLSpanElement;
  private readonly shopNetBankedRowEl: HTMLDivElement;
  private readonly shopNetBankedValEl: HTMLSpanElement;
  private readonly shopRemainingDebtRowEl: HTMLDivElement;
  private readonly shopRemainingDebtValEl: HTMLSpanElement;
  private readonly shopBankTotalEl: HTMLSpanElement;
  private readonly shopNeighborhoodSectionEl: HTMLDivElement;
  private readonly shopNeighborhoodBtns = new Map<
    NeighborhoodId,
    { btn: HTMLButtonElement; activeTag: HTMLSpanElement; lockNoteEl: HTMLDivElement }
  >();
  private readonly shopMainMenuBtn: HTMLButtonElement;
  private readonly shopNextShiftBtn: HTMLButtonElement;

  // Council Depot Workshop & Repairs modal elements (depotModal)
  private readonly depotBackdropEl: HTMLDivElement;
  private readonly depotBankCashEl: HTMLSpanElement;
  private readonly depotDebtEl: HTMLSpanElement;
  private readonly depotTabUpgradesBtn: HTMLButtonElement;
  private readonly depotTabWardrobeBtn: HTMLButtonElement;
  private readonly depotBodyEl: HTMLDivElement;
  private readonly depotUpgradesPaneEl: HTMLDivElement;
  private readonly depotWardrobePaneEl: HTMLDivElement;
  private readonly depotRepairValEl: HTMLSpanElement;
  private readonly depotRepairFillEl: HTMLDivElement;
  private readonly depotRepairBtn: HTMLButtonElement;
  private readonly depotMintBadgeEl: HTMLSpanElement;
  private readonly depotBinsNoteEl: HTMLSpanElement;
  private readonly depotCloseBtn: HTMLButtonElement;
  private readonly depotEndShiftBtn: HTMLButtonElement;
  private depotActiveTab: 'upgrades' | 'wardrobe' = 'upgrades';
  private readonly depotUpgradeCards = new Map<
    UpgradeId,
    {
      cardEl: HTMLDivElement;
      pipsEl: HTMLDivElement;
      nextLabelEl: HTMLDivElement;
      buyBtn: HTMLButtonElement;
    }
  >();
  private readonly depotOutfitCards = new Map<OutfitId, OutfitCardRefs>();

  // Standalone Change Room Wardrobe modal elements
  private readonly wardrobeBackdropEl: HTMLDivElement;
  private readonly wardrobeTitleEl: HTMLHeadingElement;
  private readonly wardrobeBankCashEl: HTMLSpanElement;
  private readonly wardrobeEquippedPillEl: HTMLSpanElement;
  private readonly wardrobeCloseBtn: HTMLButtonElement;
  private readonly wardrobeOutfitCards = new Map<OutfitId, OutfitCardRefs>();
  private wardrobeModalOpen = false;
  private lastWardrobeSig = '';

  // In-Game Pause Menu modal elements (Two-Column + Full Neighbourhood Map)
  private readonly pauseBackdropEl: HTMLDivElement;
  private readonly pauseResumeBtn: HTMLButtonElement;
  private readonly pauseGraphicsBtn: HTMLButtonElement;
  private readonly pauseFpsBtn: HTMLButtonElement;
  private readonly pauseArmCirclesBtn: HTMLButtonElement;
  private readonly pauseBloodGoreBtn: HTMLButtonElement;
  private readonly pauseMuteBtn: HTMLButtonElement;
  private readonly pauseBloomBtn: HTMLButtonElement;
  private readonly pauseMainMenuBtn: HTMLButtonElement;
  private readonly pauseMapTitleEl: HTMLSpanElement;
  private readonly pauseMapBinsEl: HTMLSpanElement;
  private readonly pauseMapCanvas: HTMLCanvasElement;
  private readonly pauseMapCtx: CanvasRenderingContext2D | null;
  private readonly pauseClearWaypointBtn: HTMLButtonElement;
  private lastMinimapData: MinimapState | null = null;

  // Modal gamepad/keyboard focus state
  private activeModalKind: 'pause' | 'tip' | 'depot' | 'wardrobe' | 'shop' | 'summary' | null = null;
  private modalFocusIndex = 0;
  private focusedModalBtn: HTMLButtonElement | null = null;

  // Cached state to avoid unnecessary DOM work at 60fps
  private lastCash = 0;
  private lastDebt = -1;
  private lastDrunkPillSig = '';
  private lastDrunkOverlayActive = false;
  private lastRadiationActive = false;
  private lastRadiationGrainMs = 0;
  private lastRadiationPillSig = '';
  private lastServoHudSig = '';
  private lastChangeRoomPrompt = '';
  private lastWheelBinPromptSig = '';
  private lastActivityLabel = '';
  private lastAudioMuted: boolean | null = null;
  private lastFpsVisible = false;
  private lastFpsText = '';
  private lastFpsTier: 'good' | 'mid' | 'low' | '' = '';
  private lastMenace = -1;
  private lastMenaceRank = '';
  private lastTruckHpSig = '';
  private lastHealthSig = '';
  private lastStaminaSig = '';
  private lastIsHidden = false;
  private lastSpeedKmh = -1;
  private lastIsReversing = false;
  private lastCameraMode: 'follow' | 'arm' | null = null;
  private lastIsMechMode = false;
  private lastIsSubmerged = false;
  private lastIsSwimming = false;
  private lastBoostLevel = -1;
  private lastIsBoosting = false;
  private lastBoostCardVisible: boolean | null = null;
  private lastJetpackSig = '';
  private lastRadioDropSig = '';
  private lastArrestSig = '';
  private lastWitnessSig = '';
  private lastBribeSig = '';
  private lastHopperFill = -1;
  private lastCompactedFloor = -1;
  private lastDensitySig = '';
  private lastSingularitySig = '';
  private lastBlackHoleSig = '';
  private lastChipperSig = '';
  private lastCompactAlertMode = '';
  private lastComboCount = 0;
  private lastComboTimerPct = -1;
  private lastMinimapDrawMs = 0;
  private lastPauseMapDrawMs = 0;
  private lastMinimapVisible = false;
  private checklistCollapsed = false;
  private lastObjectivesSig = '';
  private lastSummarySig = '';
  private lastTipModalSig = '';
  private lastDepotModalSig = '';
  private lastShopModalSig = '';
  private lastPauseModalSig = '';
  private lastDrivingBannerSig = '';
  private lastInteriorBannerSig = '';
  private lastInteriorFadeAlpha = 0;
  private lastMinimapIndoorsDim = false;
  private lastRidingSkiLift = false;
  private lastUfoBannerSig = '';
  private lastOnIce = false;
  private lastGamepadConnected: boolean | null = null;
  private lastMechUnlocked: boolean | null = null;
  private lastDrivingBorrowedCar: boolean | null = null;
  private lastDrivingPoliceCar: boolean | null = null;
  private lastHasTurboBoost: boolean | null = null;
  private lastIsOnFoot: boolean | null = null;
  private lastShowChipperHint: boolean | null = null;
  private lastPoliceBannerSig = '';
  private lastManifestSig = '';
  private lastContextPromptSig = '';
  private activeToastTimers = new Set<number>();

  private readonly onKeyDown: (e: KeyboardEvent) => void;

  public constructor(rootElement: HTMLElement, callbacks: HudCallbacks = {}) {
    this.rootElement = rootElement;
    this.callbacks = callbacks;

    this.injectStyles();

    // Main HUD root
    this.container = document.createElement('div');
    this.container.className = 'bts-hud-root';

    // 0. Subtle Radial Screen Vignette (behind HUD cards)
    const vignetteEl = document.createElement('div');
    vignetteEl.className = 'bts-vignette';
    this.container.appendChild(vignetteEl);

    // 0b. Smooth Black Fade Curtain for Pocket Interior Transitions
    this.interiorFadeEl = document.createElement('div');
    this.interiorFadeEl.className = 'bts-interior-fade';
    this.container.appendChild(this.interiorFadeEl);

    // 0c. Progressive Drunk Screen Overlay (vignette, subtle blur, sinusoidal sway)
    this.drunkOverlayEl = document.createElement('div');
    this.drunkOverlayEl.className = 'bts-drunk-overlay';
    this.container.appendChild(this.drunkOverlayEl);

    // 0d. Radiation Screen Filter (gritty 128x128 TV static grain + sickly green-amber vignette + ghosted pulse)
    this.radiationOverlayEl = document.createElement('div');
    this.radiationOverlayEl.id = 'radiation-overlay';
    this.radiationOverlayEl.className = 'bts-radiation-overlay';
    this.radiationGrainCanvas = document.createElement('canvas');
    this.radiationGrainCanvas.className = 'bts-radiation-grain';
    this.radiationGrainCanvas.width = 128;
    this.radiationGrainCanvas.height = 128;
    this.radiationGrainCtx = this.radiationGrainCanvas.getContext('2d');
    this.radiationGrainImageData = this.radiationGrainCtx
      ? this.radiationGrainCtx.createImageData(128, 128)
      : null;
    this.radiationGrainPixels = this.radiationGrainImageData
      ? new Uint32Array(this.radiationGrainImageData.data.buffer)
      : null;
    this.radiationOverlayEl.appendChild(this.radiationGrainCanvas);
    this.container.appendChild(this.radiationOverlayEl);

    // 1. Speech Bubble Layer + 3D World Score Popup Layer
    this.bubbleLayer = document.createElement('div');
    this.bubbleLayer.className = 'bts-bubble-layer';
    this.container.appendChild(this.bubbleLayer);

    this.popupLayer = document.createElement('div');
    this.popupLayer.className = 'bts-popup-layer';
    this.container.appendChild(this.popupLayer);

    // 2. Top-Left: Cash + Mute + Time-of-Day Pill + Menace Meter
    const topLeft = document.createElement('div');
    topLeft.className = 'bts-top-left';

    const cashRow = document.createElement('div');
    cashRow.className = 'bts-cash-row';

    const cashCard = document.createElement('div');
    cashCard.className = 'bts-card bts-cash-card';
    const cashLabel = document.createElement('span');
    cashLabel.className = 'bts-cash-label';
    cashLabel.textContent = 'Cash';
    this.cashValueEl = document.createElement('span');
    this.cashValueEl.className = 'bts-cash-value';
    this.cashValueEl.textContent = '$0';
    cashCard.append(cashLabel, this.cashValueEl);

    this.debtBadgeEl = document.createElement('div');
    this.debtBadgeEl.className = 'bts-debt-badge';
    this.debtBadgeEl.textContent = 'DEBT: -$0';

    this.clockPillEl = document.createElement('div');
    this.clockPillEl.className = 'bts-clock-pill';
    this.clockPillEl.textContent = '🌅 6:00 AM';

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'bts-mute-btn';
    this.muteBtn.title = 'Toggle Audio';
    this.muteBtn.textContent = '🔊';
    this.muteBtn.addEventListener('click', () => {
      this.callbacks.onToggleMute?.();
    });

    this.menuBtn = document.createElement('button');
    this.menuBtn.type = 'button';
    this.menuBtn.className = 'bts-menu-pill';
    this.menuBtn.title = 'Pause / Menu [Esc]';
    this.menuBtn.textContent = '🏠 MENU';
    this.menuBtn.addEventListener('click', () => {
      this.callbacks.onTogglePause?.();
    });

    this.fpsPillEl = document.createElement('div');
    this.fpsPillEl.className = 'bts-fps-pill';
    this.fpsPillEl.textContent = '-- FPS • MED';

    cashRow.append(cashCard, this.debtBadgeEl, this.clockPillEl, this.muteBtn, this.menuBtn, this.fpsPillEl);

    const menaceCard = document.createElement('div');
    menaceCard.className = 'bts-card bts-menace-card';

    const menaceHeader = document.createElement('div');
    menaceHeader.className = 'bts-menace-header';
    const menaceLabel = document.createElement('span');
    menaceLabel.className = 'bts-menace-label';
    menaceLabel.textContent = 'Menace';
    this.menaceRankEl = document.createElement('span');
    this.menaceRankEl.className = 'bts-menace-rank';
    this.menaceRankEl.textContent = 'Model Citizen';
    menaceHeader.append(menaceLabel, this.menaceRankEl);

    const menaceTrack = document.createElement('div');
    menaceTrack.className = 'bts-bar-track';
    this.menaceFillEl = document.createElement('div');
    this.menaceFillEl.className = 'bts-menace-fill';
    this.menacePctEl = document.createElement('span');
    this.menacePctEl.className = 'bts-menace-pct';
    this.menacePctEl.textContent = '0%';
    menaceTrack.append(this.menaceFillEl, this.menacePctEl);

    menaceCard.append(menaceHeader, menaceTrack);

    // Bin Truck / Borrowed Car Durability Bar
    this.truckHpCardEl = document.createElement('div');
    this.truckHpCardEl.className = 'bts-card bts-truck-hp-card';
    const truckHpHeader = document.createElement('div');
    truckHpHeader.className = 'bts-truck-hp-header';
    this.truckHpLabelEl = document.createElement('span');
    this.truckHpLabelEl.className = 'bts-truck-hp-label';
    this.truckHpLabelEl.textContent = '🚛 TRUCK CONDITION';
    const truckHpRight = document.createElement('div');
    truckHpRight.className = 'bts-truck-hp-right';
    this.truckHpHintEl = document.createElement('span');
    this.truckHpHintEl.className = 'bts-truck-hp-hint';
    this.truckHpHintEl.textContent = '🔧 Visit Depot!';
    this.truckHpValEl = document.createElement('span');
    this.truckHpValEl.className = 'bts-truck-hp-val';
    this.truckHpValEl.textContent = '100 / 100';
    truckHpRight.append(this.truckHpHintEl, this.truckHpValEl);
    truckHpHeader.append(this.truckHpLabelEl, truckHpRight);

    const truckHpTrack = document.createElement('div');
    truckHpTrack.className = 'bts-bar-track';
    this.truckHpFillEl = document.createElement('div');
    this.truckHpFillEl.className = 'bts-truck-hp-fill';
    truckHpTrack.appendChild(this.truckHpFillEl);
    this.truckHpCardEl.append(truckHpHeader, truckHpTrack);

    // Worker On-Foot HP Bar + Stealth Hidden Badge
    this.healthRowEl = document.createElement('div');
    this.healthRowEl.className = 'bts-health-row';

    const healthCard = document.createElement('div');
    healthCard.className = 'bts-card bts-health-card';
    const healthHeader = document.createElement('div');
    healthHeader.className = 'bts-health-header';
    const healthLabel = document.createElement('span');
    healthLabel.className = 'bts-health-label';
    healthLabel.textContent = '❤️ Worker Health';
    this.healthValEl = document.createElement('span');
    this.healthValEl.className = 'bts-health-val';
    this.healthValEl.textContent = '100 / 100 HP';
    healthHeader.append(healthLabel, this.healthValEl);

    const healthTrack = document.createElement('div');
    healthTrack.className = 'bts-bar-track';
    this.healthFillEl = document.createElement('div');
    this.healthFillEl.className = 'bts-health-fill';
    healthTrack.appendChild(this.healthFillEl);

    healthCard.append(healthHeader, healthTrack);

    this.hiddenBadgeEl = document.createElement('div');
    this.hiddenBadgeEl.className = 'bts-hidden-badge';
    this.hiddenBadgeEl.textContent = '🌿 HIDDEN';

    this.healthRowEl.append(healthCard, this.hiddenBadgeEl);

    // On-Foot Stamina Bar (right beneath On-Foot HP bar)
    this.staminaCardEl = document.createElement('div');
    this.staminaCardEl.className = 'bts-card bts-stamina-card';
    const staminaHeader = document.createElement('div');
    staminaHeader.className = 'bts-stamina-header';
    const staminaLabel = document.createElement('span');
    staminaLabel.className = 'bts-stamina-label';
    staminaLabel.textContent = '⚡ Stamina';
    this.staminaValEl = document.createElement('span');
    this.staminaValEl.className = 'bts-stamina-val';
    this.staminaValEl.textContent = '100 / 100';
    staminaHeader.append(staminaLabel, this.staminaValEl);

    const staminaTrack = document.createElement('div');
    staminaTrack.className = 'bts-stamina-track';
    this.staminaFillEl = document.createElement('div');
    this.staminaFillEl.className = 'bts-stamina-fill';
    staminaTrack.appendChild(this.staminaFillEl);
    this.staminaCardEl.append(staminaHeader, staminaTrack);

    topLeft.append(
      cashRow,
      menaceCard,
      this.truckHpCardEl,
      this.healthRowEl,
      this.staminaCardEl,
    );
    this.container.appendChild(topLeft);

    // 3. Top-Center: Audio Start Banner + Alerts + Police Pursuit Banner + Arrest Struggle Bar + Chaos Combo + Toasts
    const topCenter = document.createElement('div');
    topCenter.className = 'bts-top-center';

    this.audioBannerEl = document.createElement('div');
    this.audioBannerEl.className = 'bts-audio-banner';
    this.audioBannerEl.textContent = 'Click or press any key to start engine audio';

    this.drivingBannerEl = document.createElement('div');
    this.drivingBannerEl.className = 'bts-driving-banner';

    this.interiorBannerEl = document.createElement('div');
    this.interiorBannerEl.className = 'bts-interior-banner';

    this.drunkPillEl = document.createElement('div');
    this.drunkPillEl.className = 'bts-drunk-pill';

    this.radiationPillEl = document.createElement('div');
    this.radiationPillEl.className = 'bts-radiation-pill';

    this.skiLiftBannerEl = document.createElement('div');
    this.skiLiftBannerEl.className = 'bts-skilift-banner';
    this.skiLiftBannerEl.textContent =
      '🚡 RIDING SKI LIFT TO SUMMIT! [Q] / [E] Release Early';

    this.ufoBannerEl = document.createElement('div');
    this.ufoBannerEl.className = 'bts-ufo-banner';
    this.ufoBannerEl.textContent =
      '🛸 FLYING SAUCER • ALT 0m • [WASD] Fly • [Space] Up • [C] Down • [F] Plasma Beam • [G] Land';

    this.iceBannerEl = document.createElement('div');
    this.iceBannerEl.className = 'bts-ice-banner';
    this.iceBannerEl.textContent = '❄️ BLACK ICE — SLIPPERY!';

    this.blackHoleBannerEl = document.createElement('div');
    this.blackHoleBannerEl.className = 'bts-blackhole-banner';

    this.witnessBannerEl = document.createElement('div');
    this.witnessBannerEl.className = 'bts-witness-banner';

    this.policeBannerEl = document.createElement('div');
    this.policeBannerEl.className = 'bts-police-banner';

    this.arrestCardEl = document.createElement('div');
    this.arrestCardEl.className = 'bts-arrest-card';
    this.arrestTitleEl = document.createElement('div');
    this.arrestTitleEl.className = 'bts-arrest-title';
    this.arrestTitleEl.textContent =
      '🚨 POLICE PULLING YOU FROM CAB! HIT TURBO [F] OR DRIVE FREE!';
    const arrestTrack = document.createElement('div');
    arrestTrack.className = 'bts-arrest-track';
    this.arrestFillEl = document.createElement('div');
    this.arrestFillEl.className = 'bts-arrest-fill';
    this.arrestPctEl = document.createElement('span');
    this.arrestPctEl.className = 'bts-arrest-pct';
    this.arrestPctEl.textContent = '0%';
    arrestTrack.append(this.arrestFillEl, this.arrestPctEl);
    this.arrestCardEl.append(this.arrestTitleEl, arrestTrack);

    this.comboCardEl = document.createElement('div');
    this.comboCardEl.className = 'bts-combo-card';
    const comboHeader = document.createElement('div');
    comboHeader.className = 'bts-combo-header';
    this.comboTitleEl = document.createElement('span');
    this.comboTitleEl.className = 'bts-combo-title';
    this.comboTitleEl.textContent = 'CHAOS COMBO ×2';
    this.comboSpiceEl = document.createElement('span');
    this.comboSpiceEl.className = 'bts-combo-spice';
    comboHeader.append(this.comboTitleEl, this.comboSpiceEl);

    const comboTrack = document.createElement('div');
    comboTrack.className = 'bts-combo-track';
    this.comboFillEl = document.createElement('div');
    this.comboFillEl.className = 'bts-combo-fill';
    comboTrack.appendChild(this.comboFillEl);
    this.comboCardEl.append(comboHeader, comboTrack);

    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'bts-toast-stack';

    topCenter.append(
      this.audioBannerEl,
      this.drivingBannerEl,
      this.interiorBannerEl,
      this.drunkPillEl,
      this.radiationPillEl,
      this.skiLiftBannerEl,
      this.ufoBannerEl,
      this.iceBannerEl,
      this.blackHoleBannerEl,
      this.witnessBannerEl,
      this.policeBannerEl,
      this.arrestCardEl,
      this.comboCardEl,
      this.toastStackEl,
    );
    this.container.appendChild(topCenter);

    // 4. Top-Right: Collapsible Shift Checklist Clipboard
    const checklistWrap = document.createElement('div');
    checklistWrap.className = 'bts-checklist-wrap';

    this.clipboardEl = document.createElement('div');
    this.clipboardEl.className = 'bts-clipboard';

    const clipboardHeader = document.createElement('div');
    clipboardHeader.className = 'bts-clipboard-header';
    clipboardHeader.addEventListener('click', () => this.toggleChecklist());

    const clipboardTitle = document.createElement('span');
    clipboardTitle.className = 'bts-clipboard-title';
    clipboardTitle.textContent = '📋 Shift Checklist';

    this.checklistToggleLabelEl = document.createElement('span');
    this.checklistToggleLabelEl.className = 'bts-clipboard-toggle';
    this.checklistToggleLabelEl.textContent = 'TAB ▾';

    clipboardHeader.append(clipboardTitle, this.checklistToggleLabelEl);

    this.checklistBodyEl = document.createElement('div');
    this.checklistBodyEl.className = 'bts-clipboard-body';

    this.clipboardEl.append(clipboardHeader, this.checklistBodyEl);
    checklistWrap.appendChild(this.clipboardEl);
    this.container.appendChild(checklistWrap);

    // 5. Bottom-Left: Live Mini-Map Radar + Gamepad Indicator + Dynamic Controls Strip
    const bottomLeft = document.createElement('div');
    bottomLeft.className = 'bts-bottom-left';

    this.minimapCardEl = document.createElement('div');
    this.minimapCardEl.className = 'bts-minimap-card';

    this.minimapCanvas = document.createElement('canvas');
    this.minimapCanvas.className = 'bts-minimap-canvas';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.minimapCanvas.width = Math.round(160 * dpr);
    this.minimapCanvas.height = Math.round(160 * dpr);
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    if (this.minimapCtx) {
      this.minimapCtx.scale(dpr, dpr);
    }

    const minimapTag = document.createElement('span');
    minimapTag.className = 'bts-minimap-tag';
    minimapTag.textContent = 'RADAR';
    this.minimapCardEl.append(this.minimapCanvas, minimapTag);

    this.gamepadPillEl = document.createElement('div');
    this.gamepadPillEl.className = 'bts-gamepad-pill';
    this.gamepadPillEl.textContent = '🎮 CONTROLLER';

    this.radioDropPillEl = document.createElement('div');
    this.radioDropPillEl.className = 'bts-radio-drop-pill';
    this.radioDropPillEl.textContent = '📡 [R] RADIO SKY-DROP TRUCK!';

    this.controlsStripEl = document.createElement('div');
    this.controlsStripEl.className = 'bts-controls-strip';
    this.renderControlsStrip(false, false);

    bottomLeft.append(
      this.minimapCardEl,
      this.radioDropPillEl,
      this.gamepadPillEl,
      this.controlsStripEl,
    );
    this.container.appendChild(bottomLeft);

    // 6. Bottom-Center: Activity Pose Hint + Bribe Prompt + Context Prompt
    const bottomCenter = document.createElement('div');
    bottomCenter.className = 'bts-bottom-center';

    this.activityPillEl = document.createElement('div');
    this.activityPillEl.className = 'bts-activity-pill';

    this.bribePromptEl = document.createElement('div');
    this.bribePromptEl.className = 'bts-bribe-prompt';

    this.changeRoomPromptEl = document.createElement('div');
    this.changeRoomPromptEl.className = 'bts-secondary-prompt mode-changeroom';

    this.wheelBinPromptEl = document.createElement('div');
    this.wheelBinPromptEl.className = 'bts-secondary-prompt mode-wheelbin';

    this.contextPromptEl = document.createElement('div');
    this.contextPromptEl.className = 'bts-context-prompt';

    bottomCenter.append(
      this.activityPillEl,
      this.bribePromptEl,
      this.changeRoomPromptEl,
      this.wheelBinPromptEl,
      this.contextPromptEl,
    );
    this.container.appendChild(bottomCenter);

    // 7. Bottom-Right: Speedometer + Turbo Boost Gauge + Hopper Fill Gauge
    const bottomRight = document.createElement('div');
    bottomRight.className = 'bts-bottom-right';

    const speedBoostRow = document.createElement('div');
    speedBoostRow.className = 'bts-speed-boost-row';

    const speedCard = document.createElement('div');
    speedCard.className = 'bts-card bts-speed-card';

    const speedReadout = document.createElement('div');
    speedReadout.className = 'bts-speed-readout';
    this.speedNumEl = document.createElement('span');
    this.speedNumEl.className = 'bts-speed-num';
    this.speedNumEl.textContent = '0';
    const speedUnit = document.createElement('span');
    speedUnit.className = 'bts-speed-unit';
    speedUnit.textContent = 'km/h';
    speedReadout.append(this.speedNumEl, speedUnit);

    const speedBadges = document.createElement('div');
    speedBadges.className = 'bts-speed-badges';
    this.revBadgeEl = document.createElement('span');
    this.revBadgeEl.className = 'bts-badge bts-badge-rev';
    this.revBadgeEl.textContent = 'REV';
    this.armCamBadgeEl = document.createElement('span');
    this.armCamBadgeEl.className = 'bts-badge bts-badge-cam';
    this.armCamBadgeEl.textContent = 'ARM CAM';
    this.mechBadgeEl = document.createElement('span');
    this.mechBadgeEl.className = 'bts-badge bts-badge-mech';
    this.mechBadgeEl.textContent = '🤖 MECH MODE [M]';
    this.submergedBadgeEl = document.createElement('span');
    this.submergedBadgeEl.className = 'bts-badge bts-badge-submerged';
    this.submergedBadgeEl.textContent = '🤿 SUBMERGED';
    this.swimmingBadgeEl = document.createElement('span');
    this.swimmingBadgeEl.className = 'bts-badge bts-badge-swimming';
    this.swimmingBadgeEl.textContent = '🏊 SWIMMING';
    speedBadges.append(
      this.revBadgeEl,
      this.armCamBadgeEl,
      this.mechBadgeEl,
      this.submergedBadgeEl,
      this.swimmingBadgeEl,
    );

    speedCard.append(speedReadout, speedBadges);

    this.boostCardEl = document.createElement('div');
    this.boostCardEl.className = 'bts-card bts-boost-card';
    const boostHeader = document.createElement('div');
    boostHeader.className = 'bts-boost-header';
    this.boostLabelEl = document.createElement('span');
    this.boostLabelEl.textContent = 'TURBO [F]';
    this.boostPctEl = document.createElement('span');
    this.boostPctEl.className = 'bts-boost-pct';
    this.boostPctEl.textContent = '100%';
    boostHeader.append(this.boostLabelEl, this.boostPctEl);

    const boostTrack = document.createElement('div');
    boostTrack.className = 'bts-boost-track';
    this.boostFillEl = document.createElement('div');
    this.boostFillEl.className = 'bts-boost-fill';
    boostTrack.appendChild(this.boostFillEl);
    this.boostCardEl.append(boostHeader, boostTrack);

    speedBoostRow.append(speedCard, this.boostCardEl);

    this.manifestPillEl = document.createElement('div');
    this.manifestPillEl.className = 'bts-manifest-pill';

    // Servo-Tendril Beam Mode [T], Multi-Arm [B] & Quad Spider Jump/Climb HUD pill bar
    this.servoHudBarEl = document.createElement('div');
    this.servoHudBarEl.className = 'bts-servo-hud-bar';
    const servoRowTop = document.createElement('div');
    servoRowTop.className = 'bts-servo-pill-row';
    this.servoBeamPillEl = document.createElement('div');
    this.servoBeamPillEl.className = 'bts-servo-pill beam-off';
    servoRowTop.appendChild(this.servoBeamPillEl);
    const servoRowSub = document.createElement('div');
    servoRowSub.className = 'bts-servo-pill-row';
    this.servoMultiPillEl = document.createElement('div');
    this.servoMultiPillEl.className = 'bts-servo-pill multi-arms';
    this.servoQuadPillEl = document.createElement('div');
    this.servoQuadPillEl.className = 'bts-servo-pill quad-jump';
    servoRowSub.append(this.servoMultiPillEl, this.servoQuadPillEl);
    this.servoHudBarEl.append(servoRowTop, servoRowSub);

    this.chipperPillEl = document.createElement('div');
    this.chipperPillEl.className = 'bts-chipper-pill';

    this.jetpackCardEl = document.createElement('div');
    this.jetpackCardEl.className = 'bts-card bts-jetpack-card';
    const jetpackHeader = document.createElement('div');
    jetpackHeader.className = 'bts-jetpack-header';
    this.jetpackLabelEl = document.createElement('span');
    this.jetpackLabelEl.textContent = '🚀 MECH JETPACK [F]';
    this.jetpackPctEl = document.createElement('span');
    this.jetpackPctEl.className = 'bts-hopper-pct';
    this.jetpackPctEl.textContent = '100%';
    jetpackHeader.append(this.jetpackLabelEl, this.jetpackPctEl);
    const jetpackTrack = document.createElement('div');
    jetpackTrack.className = 'bts-boost-track';
    this.jetpackFillEl = document.createElement('div');
    this.jetpackFillEl.className = 'bts-jetpack-fill';
    jetpackTrack.appendChild(this.jetpackFillEl);
    this.jetpackCardEl.append(jetpackHeader, jetpackTrack);

    const hopperCard = document.createElement('div');
    hopperCard.className = 'bts-card bts-hopper-card';

    const hopperHeader = document.createElement('div');
    hopperHeader.className = 'bts-hopper-header';
    const hopperTitle = document.createElement('span');
    hopperTitle.className = 'bts-hopper-title';
    hopperTitle.textContent = 'Hopper Fill';
    this.hopperPctEl = document.createElement('span');
    this.hopperPctEl.className = 'bts-hopper-pct';
    this.hopperPctEl.textContent = '0%';
    hopperHeader.append(hopperTitle, this.hopperPctEl);

    const hopperTrack = document.createElement('div');
    hopperTrack.className = 'bts-bar-track';
    this.hopperFillEl = document.createElement('div');
    this.hopperFillEl.className = 'bts-hopper-fill';
    this.hopperFloorEl = document.createElement('div');
    this.hopperFloorEl.className = 'bts-hopper-floor empty';
    hopperTrack.append(this.hopperFillEl, this.hopperFloorEl);

    this.densityWrapEl = document.createElement('div');
    this.densityWrapEl.className = 'bts-density-wrap';
    const densityHeader = document.createElement('div');
    densityHeader.className = 'bts-density-header';
    const densityTitle = document.createElement('span');
    densityTitle.textContent = '🕳️ Compactor Density';
    this.densityValEl = document.createElement('span');
    this.densityValEl.className = 'bts-hopper-pct';
    this.densityValEl.textContent = 'Density: 0%';
    densityHeader.append(densityTitle, this.densityValEl);
    const densityTrack = document.createElement('div');
    densityTrack.className = 'bts-density-track';
    this.densityFillEl = document.createElement('div');
    this.densityFillEl.className = 'bts-density-fill';
    densityTrack.appendChild(this.densityFillEl);
    this.singularityWarnEl = document.createElement('div');
    this.singularityWarnEl.className = 'bts-singularity-warn';
    this.densityWrapEl.append(densityHeader, densityTrack, this.singularityWarnEl);

    this.compactAlertEl = document.createElement('div');
    this.compactAlertEl.className = 'bts-compact-alert';
    this.compactAlertEl.textContent = 'PRESS R TO COMPACT!';

    hopperCard.append(hopperHeader, hopperTrack, this.densityWrapEl, this.compactAlertEl);
    bottomRight.append(
      speedBoostRow,
      this.jetpackCardEl,
      this.servoHudBarEl,
      this.manifestPillEl,
      this.chipperPillEl,
      hopperCard,
    );
    this.container.appendChild(bottomRight);

    // 8. End-of-Shift Summary Modal
    this.modalBackdropEl = document.createElement('div');
    this.modalBackdropEl.className = 'bts-modal-backdrop';

    const modalCard = document.createElement('div');
    modalCard.className = 'bts-modal-card';

    const modalBanner = document.createElement('div');
    modalBanner.className = 'bts-modal-banner';
    const modalTitle = document.createElement('h2');
    modalTitle.className = 'bts-modal-title';
    modalTitle.textContent = 'SHIFT COMPLETE!';
    this.modalRankEl = document.createElement('span');
    this.modalRankEl.className = 'bts-modal-rank';
    this.modalRankEl.textContent = 'Model Citizen';
    modalBanner.append(modalTitle, this.modalRankEl);

    const modalBody = document.createElement('div');
    modalBody.className = 'bts-modal-body';

    const receiptRows = document.createElement('div');
    receiptRows.className = 'bts-receipt-rows';

    const officialRow = this.createReceiptRow('Official Pay');
    this.modalOfficialPayEl = officialRow.valueEl;
    const mischiefRow = this.createReceiptRow('Mischief Bonus');
    this.modalMischiefBonusEl = mischiefRow.valueEl;
    const totalRow = this.createReceiptRow('Total Pay', true);
    this.modalTotalPayEl = totalRow.valueEl;

    receiptRows.append(officialRow.rowEl, mischiefRow.rowEl, totalRow.rowEl);

    const statsGrid = document.createElement('div');
    statsGrid.className = 'bts-stats-grid';

    const binsStat = this.createStatBox('Bins Emptied');
    this.modalBinsEl = binsStat.valueEl;
    const localsStat = this.createStatBox('Locals Binned');
    this.modalLocalsEl = localsStat.valueEl;
    const propsStat = this.createStatBox('Props Stolen');
    this.modalPropsEl = propsStat.valueEl;
    const structuresStat = this.createStatBox('Structures Smashed');
    this.modalStructuresEl = structuresStat.valueEl;

    statsGrid.append(binsStat.boxEl, localsStat.boxEl, propsStat.boxEl, structuresStat.boxEl);

    const modalActions = document.createElement('div');
    modalActions.className = 'bts-modal-actions';

    this.summaryChaosBtn = document.createElement('button');
    this.summaryChaosBtn.type = 'button';
    this.summaryChaosBtn.className = 'bts-btn bts-btn-chaos';
    this.summaryChaosBtn.textContent = 'Keep Causing Chaos';
    this.summaryChaosBtn.addEventListener('click', () => {
      this.callbacks.onContinueShift?.();
    });

    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'bts-btn bts-btn-restart';
    restartBtn.textContent = 'New Shift';
    restartBtn.addEventListener('click', () => {
      this.callbacks.onRestartShift?.();
    });

    modalActions.append(this.summaryChaosBtn, restartBtn);
    modalBody.append(receiptRows, statsGrid, modalActions);
    modalCard.append(modalBanner, modalBody);
    this.modalBackdropEl.appendChild(modalCard);
    this.container.appendChild(this.modalBackdropEl);

    // 9. Tip Zone Dump Summary Modal
    this.tipBackdropEl = document.createElement('div');
    this.tipBackdropEl.className = 'bts-modal-backdrop';

    const tipCard = document.createElement('div');
    tipCard.className = 'bts-modal-card bts-tip-card';

    const tipBanner = document.createElement('div');
    tipBanner.className = 'bts-tip-banner';
    const tipTitle = document.createElement('h2');
    tipTitle.className = 'bts-modal-title';
    tipTitle.textContent = 'TIP DUMP COMPLETE!';
    this.tipSubtitleEl = document.createElement('span');
    this.tipSubtitleEl.className = 'bts-tip-subtitle';
    this.tipSubtitleEl.textContent = 'Hopper Emptied';
    tipBanner.append(tipTitle, this.tipSubtitleEl);

    const tipBody = document.createElement('div');
    tipBody.className = 'bts-modal-body';

    this.tipNightBannerEl = document.createElement('div');
    this.tipNightBannerEl.className = 'bts-tip-night-banner';
    this.tipNightBannerEl.textContent =
      '🌙 TIP CLOSED FOR NIGHT — Final Drop-Off Only! Shift Must End.';

    const tipProgressCard = document.createElement('div');
    tipProgressCard.className = 'bts-tip-progress-card';
    this.tipBinsTitleEl = document.createElement('div');
    this.tipBinsTitleEl.className = 'bts-tip-bins-title';
    this.tipBinsTitleEl.textContent = 'Bins Collected: 0 / 0';
    const tipProgressTrack = document.createElement('div');
    tipProgressTrack.className = 'bts-tip-progress-track';
    this.tipProgressFillEl = document.createElement('div');
    this.tipProgressFillEl.className = 'bts-tip-progress-fill';
    this.tipProgressPctEl = document.createElement('span');
    this.tipProgressPctEl.className = 'bts-tip-progress-pct';
    this.tipProgressPctEl.textContent = '0%';
    tipProgressTrack.append(this.tipProgressFillEl, this.tipProgressPctEl);
    tipProgressCard.append(this.tipBinsTitleEl, tipProgressTrack);

    const tipPayRows = document.createElement('div');
    tipPayRows.className = 'bts-receipt-rows';
    const projectedRow = this.createReceiptRow('Projected Shift Pay if Ending Now');
    this.tipProjectedPayEl = projectedRow.valueEl;
    const fullPayRow = this.createReceiptRow('Full Shift Pay (All Bins)');
    this.tipFullPayEl = fullPayRow.valueEl;
    const sideJobRow = this.createReceiptRow('Side-Job Bonuses Earned');
    this.tipSideJobRowEl = sideJobRow.rowEl;
    this.tipSideJobPayEl = sideJobRow.valueEl;
    this.tipSideJobRowEl.style.display = 'none';
    tipPayRows.append(projectedRow.rowEl, fullPayRow.rowEl, sideJobRow.rowEl);

    this.tipPayNoteEl = document.createElement('div');
    this.tipPayNoteEl.className = 'bts-tip-pay-note note-warn';
    this.tipPayNoteEl.textContent = 'Ending early reduces shift pay!';

    const tipActions = document.createElement('div');
    tipActions.className = 'bts-tip-actions';

    this.tipPrimaryBtn = document.createElement('button');
    this.tipPrimaryBtn.type = 'button';
    this.tipPrimaryBtn.className = 'bts-btn bts-btn-primary-green';
    this.tipPrimaryBtn.textContent = '🚚 Continue Shift (Collect Remaining Bins)';
    this.tipPrimaryBtn.addEventListener('click', () => {
      if (this.currentTipClosedForNight || this.currentTipAllBins) {
        this.callbacks.onTipEndShift?.();
      } else {
        this.callbacks.onTipContinueShift?.();
      }
    });

    this.tipSecondaryBtn = document.createElement('button');
    this.tipSecondaryBtn.type = 'button';
    this.tipSecondaryBtn.className = 'bts-btn bts-btn-muted';
    this.tipSecondaryBtn.textContent = 'End Shift Early ($0)';
    this.tipSecondaryBtn.addEventListener('click', () => {
      if (this.currentTipClosedForNight) {
        return;
      }
      if (this.currentTipAllBins) {
        this.callbacks.onTipContinueShift?.();
      } else {
        this.callbacks.onTipEndShift?.();
      }
    });

    tipActions.append(this.tipPrimaryBtn, this.tipSecondaryBtn);
    tipBody.append(
      this.tipNightBannerEl,
      tipProgressCard,
      tipPayRows,
      this.tipPayNoteEl,
      tipActions,
    );
    tipCard.append(tipBanner, tipBody);
    this.tipBackdropEl.appendChild(tipCard);
    this.container.appendChild(this.tipBackdropEl);

    // 10. End-of-Shift Paycheck & Report Card Modal (upgradeShopModal)
    this.shopBackdropEl = document.createElement('div');
    this.shopBackdropEl.className = 'bts-modal-backdrop';

    const shopCard = document.createElement('div');
    shopCard.className = 'bts-paycheck-card';

    const shopBanner = document.createElement('div');
    shopBanner.className = 'bts-paycheck-banner';
    this.shopTitleEl = document.createElement('h2');
    this.shopTitleEl.className = 'bts-shop-title';
    this.shopTitleEl.textContent = '💰 SHIFT #1 PAYCHECK & REPORT CARD';

    const shopMetaRow = document.createElement('div');
    shopMetaRow.className = 'bts-shop-meta-row';
    this.shopBankCashEl = document.createElement('span');
    this.shopBankCashEl.className = 'bts-shop-bank-pill';
    this.shopBankCashEl.textContent = 'Banked Cash: $0';
    this.shopEarnedEl = document.createElement('span');
    this.shopEarnedEl.className = 'bts-shop-earned-pill';
    this.shopEarnedEl.textContent = '+$0 Shift Earnings';
    this.shopDebtPillEl = document.createElement('span');
    this.shopDebtPillEl.className = 'bts-shop-debt-pill';
    this.shopDebtPillEl.textContent = 'Debt: -$0';
    shopMetaRow.append(this.shopBankCashEl, this.shopEarnedEl, this.shopDebtPillEl);
    shopBanner.append(this.shopTitleEl, shopMetaRow);

    const shopBody = document.createElement('div');
    shopBody.className = 'bts-paycheck-body';
    shopBody.addEventListener('wheel', (e: WheelEvent) => {
      e.stopPropagation();
    }, { passive: true });

    this.shopArrestedBannerEl = document.createElement('div');
    this.shopArrestedBannerEl.className = 'bts-shop-banner-alert arrested';
    this.shopArrestedBannerEl.textContent =
      "🚓 BUSTED! Shift Ended Early — You'll Start Next Shift in Jail!";

    this.shopUnlockBannerEl = document.createElement('div');
    this.shopUnlockBannerEl.className = 'bts-shop-banner-alert unlocked';
    this.shopUnlockBannerEl.textContent =
      '🏖️ NEW NEIGHBOURHOOD UNLOCKED: BAYSIDE HEIGHTS!';

    const shopProgressCard = document.createElement('div');
    shopProgressCard.className = 'bts-tip-progress-card';
    this.shopBinsTitleEl = document.createElement('div');
    this.shopBinsTitleEl.className = 'bts-tip-bins-title';
    this.shopBinsTitleEl.textContent = 'Bins Collected: 0 / 0';
    const shopBinsTrack = document.createElement('div');
    shopBinsTrack.className = 'bts-tip-progress-track';
    this.shopBinsFillEl = document.createElement('div');
    this.shopBinsFillEl.className = 'bts-tip-progress-fill';
    this.shopBinsPctEl = document.createElement('span');
    this.shopBinsPctEl.className = 'bts-tip-progress-pct';
    this.shopBinsPctEl.textContent = '0%';
    shopBinsTrack.append(this.shopBinsFillEl, this.shopBinsPctEl);
    shopProgressCard.append(this.shopBinsTitleEl, shopBinsTrack);

    const paycheckRows = document.createElement('div');
    paycheckRows.className = 'bts-receipt-rows';

    const baseEarningsRow = this.createReceiptRow('Base Shift Earnings');
    this.shopBaseEarningsLabelEl = baseEarningsRow.rowEl.firstElementChild as HTMLSpanElement;
    this.shopBaseEarningsEl = baseEarningsRow.valueEl;

    this.shopJailFineRowEl = document.createElement('div');
    this.shopJailFineRowEl.className = 'bts-receipt-row penalty';
    this.shopJailFineRowEl.style.display = 'none';
    const jailFineLabel = document.createElement('span');
    jailFineLabel.textContent = '🚓 Jail Processing Fine';
    this.shopJailFineValEl = document.createElement('span');
    this.shopJailFineValEl.textContent = '-$0';
    this.shopJailFineRowEl.append(jailFineLabel, this.shopJailFineValEl);

    this.shopPenaltyRowEl = document.createElement('div');
    this.shopPenaltyRowEl.className = 'bts-receipt-row penalty';
    this.shopPenaltyRowEl.style.display = 'none';
    this.shopPenaltyLabelEl = document.createElement('span');
    this.shopPenaltyLabelEl.textContent = 'Penalty Fee';
    this.shopPenaltyValEl = document.createElement('span');
    this.shopPenaltyValEl.textContent = '-$0';
    this.shopPenaltyRowEl.append(this.shopPenaltyLabelEl, this.shopPenaltyValEl);

    this.shopDebtPaidRowEl = document.createElement('div');
    this.shopDebtPaidRowEl.className = 'bts-receipt-row debt-paid';
    this.shopDebtPaidRowEl.style.display = 'none';
    this.shopDebtPaidLabelEl = document.createElement('span');
    this.shopDebtPaidLabelEl.textContent = '💳 Automatically Paid Toward Debt';
    this.shopDebtPaidValEl = document.createElement('span');
    this.shopDebtPaidValEl.textContent = '-$0';
    this.shopDebtPaidRowEl.append(this.shopDebtPaidLabelEl, this.shopDebtPaidValEl);

    this.shopBankDebtAutoPayRowEl = document.createElement('div');
    this.shopBankDebtAutoPayRowEl.className = 'bts-receipt-row debt-paid';
    this.shopBankDebtAutoPayRowEl.style.display = 'none';
    const bankDebtAutoPayLabel = document.createElement('span');
    bankDebtAutoPayLabel.textContent = '💳 Banked Cash Auto-Paid to Debt';
    this.shopBankDebtAutoPayValEl = document.createElement('span');
    this.shopBankDebtAutoPayValEl.textContent = '-$0';
    this.shopBankDebtAutoPayRowEl.append(bankDebtAutoPayLabel, this.shopBankDebtAutoPayValEl);

    this.shopDebtInterestRowEl = document.createElement('div');
    this.shopDebtInterestRowEl.className = 'bts-receipt-row debt-interest';
    this.shopDebtInterestRowEl.style.display = 'none';
    const debtInterestLabel = document.createElement('span');
    debtInterestLabel.textContent = '📈 Daily Debt Interest (10%)';
    this.shopDebtInterestValEl = document.createElement('span');
    this.shopDebtInterestValEl.textContent = '+$0 → Remaining Debt: $0';
    this.shopDebtInterestRowEl.append(debtInterestLabel, this.shopDebtInterestValEl);

    this.shopNetBankedRowEl = document.createElement('div');
    this.shopNetBankedRowEl.className = 'bts-receipt-row net-banked';
    this.shopNetBankedRowEl.style.display = 'none';
    const netBankedLabel = document.createElement('span');
    netBankedLabel.textContent = '💵 Net Cash Banked';
    this.shopNetBankedValEl = document.createElement('span');
    this.shopNetBankedValEl.textContent = '+$0';
    this.shopNetBankedRowEl.append(netBankedLabel, this.shopNetBankedValEl);

    this.shopRemainingDebtRowEl = document.createElement('div');
    this.shopRemainingDebtRowEl.className = 'bts-receipt-row debt-remaining';
    this.shopRemainingDebtRowEl.style.display = 'none';
    const remainingDebtLabel = document.createElement('span');
    remainingDebtLabel.textContent = '🧾 Remaining Debt';
    this.shopRemainingDebtValEl = document.createElement('span');
    this.shopRemainingDebtValEl.textContent = '$0';
    this.shopRemainingDebtRowEl.append(remainingDebtLabel, this.shopRemainingDebtValEl);

    const bankTotalRow = this.createReceiptRow('Updated Banked Cash', true);
    this.shopBankTotalEl = bankTotalRow.valueEl;

    paycheckRows.append(
      baseEarningsRow.rowEl,
      this.shopJailFineRowEl,
      this.shopPenaltyRowEl,
      this.shopDebtPaidRowEl,
      this.shopBankDebtAutoPayRowEl,
      this.shopDebtInterestRowEl,
      this.shopNetBankedRowEl,
      this.shopRemainingDebtRowEl,
      bankTotalRow.rowEl,
    );

    const depotTipNote = document.createElement('div');
    depotTipNote.className = 'bts-paycheck-depot-tip';
    depotTipNote.textContent =
      '🔧 Tip: Visit the Council Depot during your shift for Truck Repairs & Upgrades!';

    shopBody.append(
      this.shopArrestedBannerEl,
      this.shopUnlockBannerEl,
      shopProgressCard,
      paycheckRows,
      depotTipNote,
    );

    // Neighbourhood Selector Cards (pick Sunnyvale or Bayside for next shift)
    this.shopNeighborhoodSectionEl = document.createElement('div');
    this.shopNeighborhoodSectionEl.className = 'bts-neighborhood-section visible';
    const neighborhoodHeading = document.createElement('div');
    neighborhoodHeading.className = 'bts-neighborhood-heading';
    neighborhoodHeading.textContent = '🗺️ Select Next Shift Neighbourhood';
    const neighborhoodGrid = document.createElement('div');
    neighborhoodGrid.className = 'bts-neighborhood-grid';

    for (const def of NEIGHBORHOOD_CATALOG) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bts-neighborhood-card';
      btn.addEventListener('click', () => {
        this.callbacks.onSelectNeighborhood?.(def.id);
      });

      const badge = document.createElement('span');
      badge.className = 'bts-neighborhood-badge';
      badge.textContent = def.badge;

      const info = document.createElement('div');
      info.className = 'bts-neighborhood-info';
      const nameRow = document.createElement('div');
      nameRow.className = 'bts-neighborhood-name-row';
      const nameEl = document.createElement('span');
      nameEl.className = 'bts-neighborhood-name';
      nameEl.textContent = def.name;
      const activeTag = document.createElement('span');
      activeTag.className = 'bts-neighborhood-active-tag';
      activeTag.textContent = '✓ SELECTED';
      nameRow.append(nameEl, activeTag);

      const subEl = document.createElement('div');
      subEl.className = 'bts-neighborhood-sub';
      subEl.textContent = def.subtitle;

      const lockNoteEl = document.createElement('div');
      lockNoteEl.className = 'bts-neighborhood-lock-note';
      lockNoteEl.textContent =
        def.id === 'area51'
          ? 'Clear all bins in Mt. Snowy Alpine Resort to unlock'
          : def.id === 'alpine'
            ? 'Clear 100% of Bayside bins to unlock'
            : 'Clear 100% of Sunnyvale bins to unlock';

      info.append(nameRow, subEl, lockNoteEl);
      btn.append(badge, info);
      neighborhoodGrid.appendChild(btn);
      this.shopNeighborhoodBtns.set(def.id, { btn, activeTag, lockNoteEl });
    }

    this.shopNeighborhoodSectionEl.append(neighborhoodHeading, neighborhoodGrid);

    const shopFooter = document.createElement('div');
    shopFooter.className = 'bts-shop-footer';
    const footerLeft = document.createElement('div');
    footerLeft.className = 'bts-shop-footer-left';

    const autoSaveBadge = document.createElement('span');
    autoSaveBadge.className = 'bts-autosave-badge';
    autoSaveBadge.textContent = '✓ Progress Auto-Saved';
    footerLeft.appendChild(autoSaveBadge);

    const footerRight = document.createElement('div');
    footerRight.className = 'bts-shop-footer-right';

    this.shopMainMenuBtn = document.createElement('button');
    this.shopMainMenuBtn.type = 'button';
    this.shopMainMenuBtn.className = 'bts-btn bts-btn-main-menu';
    this.shopMainMenuBtn.textContent = '🏠 Main Menu';
    this.shopMainMenuBtn.addEventListener('click', () => {
      this.callbacks.onReturnToMainMenu?.();
    });

    this.shopNextShiftBtn = document.createElement('button');
    this.shopNextShiftBtn.type = 'button';
    this.shopNextShiftBtn.className = 'bts-btn bts-btn-next-shift';
    this.shopNextShiftBtn.textContent = '▶ Start Next Shift';
    this.shopNextShiftBtn.addEventListener('click', () => {
      this.callbacks.onStartNextShift?.();
    });

    footerRight.append(this.shopMainMenuBtn, this.shopNextShiftBtn);
    shopFooter.append(footerLeft, footerRight);
    shopCard.append(shopBanner, shopBody, this.shopNeighborhoodSectionEl, shopFooter);
    this.shopBackdropEl.appendChild(shopCard);
    this.container.appendChild(this.shopBackdropEl);

    // 10b. Council Depot Workshop & Repairs Modal (depotModal)
    this.depotBackdropEl = document.createElement('div');
    this.depotBackdropEl.className = 'bts-modal-backdrop';

    const depotCard = document.createElement('div');
    depotCard.className = 'bts-depot-card';

    const depotBanner = document.createElement('div');
    depotBanner.className = 'bts-depot-banner';
    const depotTitle = document.createElement('h2');
    depotTitle.className = 'bts-shop-title';
    depotTitle.textContent = '🔧 COUNCIL DEPOT — WORKSHOP & REPAIRS';
    const depotMetaRow = document.createElement('div');
    depotMetaRow.className = 'bts-shop-meta-row';
    this.depotBankCashEl = document.createElement('span');
    this.depotBankCashEl.className = 'bts-shop-bank-pill';
    this.depotBankCashEl.textContent = 'Banked Cash: $0';
    this.depotDebtEl = document.createElement('span');
    this.depotDebtEl.className = 'bts-shop-debt-pill';
    this.depotDebtEl.textContent = 'Council Debt: -$0';
    depotMetaRow.append(this.depotBankCashEl, this.depotDebtEl);
    depotBanner.append(depotTitle, depotMetaRow);

    // Depot Mode Toggle Tab Bar (Truck Upgrades | Driver Wardrobe)
    const depotTabs = document.createElement('div');
    depotTabs.className = 'bts-depot-tabs';

    this.depotTabUpgradesBtn = document.createElement('button');
    this.depotTabUpgradesBtn.type = 'button';
    this.depotTabUpgradesBtn.className = 'bts-depot-tab-btn active';
    this.depotTabUpgradesBtn.textContent = '🔧 TRUCK UPGRADES';
    this.depotTabUpgradesBtn.addEventListener('click', () => {
      this.setDepotTab('upgrades');
    });

    this.depotTabWardrobeBtn = document.createElement('button');
    this.depotTabWardrobeBtn.type = 'button';
    this.depotTabWardrobeBtn.className = 'bts-depot-tab-btn wardrobe-tab';
    this.depotTabWardrobeBtn.textContent = '🧥 DRIVER WARDROBE';
    this.depotTabWardrobeBtn.addEventListener('click', () => {
      this.setDepotTab('wardrobe');
    });

    depotTabs.append(this.depotTabUpgradesBtn, this.depotTabWardrobeBtn);

    const depotBody = document.createElement('div');
    depotBody.className = 'bts-shop-body bts-depot-body';
    depotBody.addEventListener('wheel', (e: WheelEvent) => {
      e.stopPropagation();
    }, { passive: true });
    this.depotBodyEl = depotBody;

    this.depotUpgradesPaneEl = document.createElement('div');
    this.depotUpgradesPaneEl.className = 'bts-depot-pane';

    // Truck Repair Card at top of Depot modal
    const repairCard = document.createElement('div');
    repairCard.className = 'bts-depot-repair-card';

    const repairLeft = document.createElement('div');
    repairLeft.className = 'bts-depot-repair-left';
    const repairHead = document.createElement('div');
    repairHead.className = 'bts-depot-repair-head';
    const repairLabel = document.createElement('span');
    repairLabel.textContent = '🚛 Bin Truck Durability';
    this.depotRepairValEl = document.createElement('span');
    this.depotRepairValEl.textContent = '100 / 100 HP';
    repairHead.append(repairLabel, this.depotRepairValEl);

    const repairTrack = document.createElement('div');
    repairTrack.className = 'bts-bar-track';
    this.depotRepairFillEl = document.createElement('div');
    this.depotRepairFillEl.className = 'bts-truck-hp-fill';
    repairTrack.appendChild(this.depotRepairFillEl);
    repairLeft.append(repairHead, repairTrack);

    const repairActions = document.createElement('div');
    repairActions.className = 'bts-depot-repair-actions';

    this.depotRepairBtn = document.createElement('button');
    this.depotRepairBtn.type = 'button';
    this.depotRepairBtn.className = 'bts-depot-repair-btn';
    this.depotRepairBtn.textContent = '🔧 Repair Bin Truck (-$0)';
    this.depotRepairBtn.addEventListener('click', () => {
      if (this.depotRepairBtn.getAttribute('aria-disabled') === 'true') {
        this.showToast('Not enough cash to repair the truck!', 'info');
        return;
      }
      this.callbacks.onDepotRepair?.();
    });

    this.depotMintBadgeEl = document.createElement('span');
    this.depotMintBadgeEl.className = 'bts-depot-mint-badge';
    this.depotMintBadgeEl.textContent = '✓ Truck in Mint Condition!';

    repairActions.append(this.depotRepairBtn, this.depotMintBadgeEl);
    repairCard.append(repairLeft, repairActions);
    this.depotUpgradesPaneEl.appendChild(repairCard);

    // Upgrades Grid inside Council Depot (renders ALL upgrades from UPGRADE_CATALOG)
    const depotGrid = document.createElement('div');
    depotGrid.className = 'bts-shop-grid bts-depot-grid';
    depotGrid.addEventListener('wheel', (e: WheelEvent) => {
      e.stopPropagation();
    }, { passive: true });

    for (const def of UPGRADE_CATALOG) {
      const cardEl = document.createElement('div');
      cardEl.className = 'bts-upgrade-card';

      const topEl = document.createElement('div');
      topEl.className = 'bts-upgrade-top';
      const iconEl = document.createElement('div');
      iconEl.className = 'bts-upgrade-icon';
      iconEl.textContent = def.icon;
      const titleWrap = document.createElement('div');
      titleWrap.className = 'bts-upgrade-title-wrap';
      const nameEl = document.createElement('div');
      nameEl.className = 'bts-upgrade-name';
      nameEl.textContent = def.name;
      const pipsEl = document.createElement('div');
      pipsEl.className = 'bts-upgrade-pips';
      titleWrap.append(nameEl, pipsEl);
      topEl.append(iconEl, titleWrap);

      const descEl = document.createElement('div');
      descEl.className = 'bts-upgrade-desc';
      descEl.textContent = def.description;

      const nextLabelEl = document.createElement('div');
      nextLabelEl.className = 'bts-upgrade-next';

      const buyBtn = document.createElement('button');
      buyBtn.type = 'button';
      buyBtn.className = 'bts-upgrade-buy-btn';
      buyBtn.dataset.state = 'buy';
      buyBtn.addEventListener('click', () => {
        const btnState = buyBtn.dataset.state;
        if (btnState === 'maxed') {
          this.showToast(`${def.name} is already at max level!`, 'info');
          return;
        }
        if (btnState === 'locked') {
          this.showToast(
            `🔒 ${buyBtn.dataset.lockReason || 'Locked — meet prerequisites first!'}`,
            'info',
          );
          return;
        }
        if (btnState === 'unaffordable') {
          this.showToast('Not enough cash for this upgrade!', 'info');
          return;
        }
        this.callbacks.onBuyUpgrade?.(def.id);
      });

      cardEl.append(topEl, descEl, nextLabelEl, buyBtn);
      depotGrid.appendChild(cardEl);
      this.depotUpgradeCards.set(def.id, {
        cardEl,
        pipsEl,
        nextLabelEl,
        buyBtn,
      });
    }

    this.depotUpgradesPaneEl.appendChild(depotGrid);

    // Driver Wardrobe Pane inside Council Depot (all 9 outfits from OUTFIT_CATALOG)
    this.depotWardrobePaneEl = document.createElement('div');
    this.depotWardrobePaneEl.className = 'bts-depot-pane hidden';
    const depotOutfitGrid = document.createElement('div');
    depotOutfitGrid.className = 'bts-outfit-grid';
    depotOutfitGrid.addEventListener('wheel', (e: WheelEvent) => {
      e.stopPropagation();
    }, { passive: true });
    for (const def of OUTFIT_CATALOG) {
      const refs = this.buildOutfitCard(def);
      depotOutfitGrid.appendChild(refs.cardEl);
      this.depotOutfitCards.set(def.id, refs);
    }
    this.depotWardrobePaneEl.appendChild(depotOutfitGrid);

    depotBody.append(this.depotUpgradesPaneEl, this.depotWardrobePaneEl);

    const depotFooter = document.createElement('div');
    depotFooter.className = 'bts-shop-footer';
    const depotFooterLeft = document.createElement('div');
    depotFooterLeft.className = 'bts-shop-footer-left';
    this.depotBinsNoteEl = document.createElement('span');
    this.depotBinsNoteEl.className = 'bts-depot-bins-note';
    this.depotBinsNoteEl.textContent = 'Bins Collected: 0 / 0';
    depotFooterLeft.appendChild(this.depotBinsNoteEl);

    const depotFooterRight = document.createElement('div');
    depotFooterRight.className = 'bts-shop-footer-right';

    this.depotCloseBtn = document.createElement('button');
    this.depotCloseBtn.type = 'button';
    this.depotCloseBtn.className = 'bts-btn bts-btn-depot-road';
    this.depotCloseBtn.textContent = '🚚 Back on the Road';
    this.depotCloseBtn.addEventListener('click', () => {
      this.callbacks.onDepotClose?.();
    });

    this.depotEndShiftBtn = document.createElement('button');
    this.depotEndShiftBtn.type = 'button';
    this.depotEndShiftBtn.className = 'bts-btn bts-btn-depot-end';
    this.depotEndShiftBtn.textContent = '🏁 Return Truck & End Shift ($0)';
    this.depotEndShiftBtn.addEventListener('click', () => {
      this.callbacks.onDepotEndShift?.();
    });

    depotFooterRight.append(this.depotCloseBtn, this.depotEndShiftBtn);
    depotFooter.append(depotFooterLeft, depotFooterRight);
    depotCard.append(depotBanner, depotTabs, depotBody, depotFooter);
    this.depotBackdropEl.appendChild(depotCard);
    this.container.appendChild(this.depotBackdropEl);

    // 10c. Standalone Change Room Outfit Modal (Beach / Ski Base / Decontamination Lockers)
    this.wardrobeBackdropEl = document.createElement('div');
    this.wardrobeBackdropEl.className = 'bts-modal-backdrop';
    this.wardrobeBackdropEl.addEventListener('click', (e: MouseEvent) => {
      if (e.target === this.wardrobeBackdropEl && this.wardrobeModalOpen) {
        this.closeWardrobeModal();
        this.callbacks.onCloseWardrobe?.();
      }
    });

    const wardrobeCard = document.createElement('div');
    wardrobeCard.className = 'bts-wardrobe-card';

    const wardrobeBanner = document.createElement('div');
    wardrobeBanner.className = 'bts-wardrobe-banner';
    this.wardrobeTitleEl = document.createElement('h2');
    this.wardrobeTitleEl.className = 'bts-shop-title';
    this.wardrobeTitleEl.textContent = '🧥 CHANGE ROOM — DRIVER WARDROBE';
    const wardrobeMetaRow = document.createElement('div');
    wardrobeMetaRow.className = 'bts-shop-meta-row';
    this.wardrobeBankCashEl = document.createElement('span');
    this.wardrobeBankCashEl.className = 'bts-shop-bank-pill';
    this.wardrobeBankCashEl.textContent = 'Banked Cash: $0';
    this.wardrobeEquippedPillEl = document.createElement('span');
    this.wardrobeEquippedPillEl.className = 'bts-wardrobe-equipped-pill';
    this.wardrobeEquippedPillEl.textContent = 'Wearing: 🦺 Council Hi-Vis Classic';
    wardrobeMetaRow.append(this.wardrobeBankCashEl, this.wardrobeEquippedPillEl);
    wardrobeBanner.append(this.wardrobeTitleEl, wardrobeMetaRow);

    const wardrobeBody = document.createElement('div');
    wardrobeBody.className = 'bts-shop-body bts-depot-body';
    wardrobeBody.addEventListener('wheel', (e: WheelEvent) => {
      e.stopPropagation();
    }, { passive: true });

    const wardrobeGrid = document.createElement('div');
    wardrobeGrid.className = 'bts-outfit-grid';
    wardrobeGrid.addEventListener('wheel', (e: WheelEvent) => {
      e.stopPropagation();
    }, { passive: true });
    for (const def of OUTFIT_CATALOG) {
      const refs = this.buildOutfitCard(def);
      wardrobeGrid.appendChild(refs.cardEl);
      this.wardrobeOutfitCards.set(def.id, refs);
    }
    wardrobeBody.appendChild(wardrobeGrid);

    const wardrobeFooter = document.createElement('div');
    wardrobeFooter.className = 'bts-shop-footer';
    const wardrobeFooterNote = document.createElement('span');
    wardrobeFooterNote.className = 'bts-depot-bins-note';
    wardrobeFooterNote.textContent = '🧥 Swap outfits anytime — functional suits apply instantly!';
    this.wardrobeCloseBtn = document.createElement('button');
    this.wardrobeCloseBtn.type = 'button';
    this.wardrobeCloseBtn.className = 'bts-btn bts-btn-depot-road';
    this.wardrobeCloseBtn.textContent = '✕ Close Change Room [ESC]';
    this.wardrobeCloseBtn.addEventListener('click', () => {
      this.closeWardrobeModal();
      this.callbacks.onCloseWardrobe?.();
    });
    wardrobeFooter.append(wardrobeFooterNote, this.wardrobeCloseBtn);

    wardrobeCard.append(wardrobeBanner, wardrobeBody, wardrobeFooter);
    this.wardrobeBackdropEl.appendChild(wardrobeCard);
    this.container.appendChild(this.wardrobeBackdropEl);

    // 11. In-Game Pause Menu Modal (Two-Column Layout + Full Neighbourhood Map)
    this.pauseBackdropEl = document.createElement('div');
    this.pauseBackdropEl.className = 'bts-modal-backdrop';

    const pauseCard = document.createElement('div');
    pauseCard.className = 'bts-modal-card bts-pause-card';

    const pauseBanner = document.createElement('div');
    pauseBanner.className = 'bts-pause-banner';
    const pauseTitle = document.createElement('h2');
    pauseTitle.className = 'bts-modal-title';
    pauseTitle.textContent = '⏸ PAUSED';
    const pauseSubtitle = document.createElement('span');
    pauseSubtitle.className = 'bts-pause-subtitle';
    pauseSubtitle.textContent = '[ESC] or [START] to Resume';
    pauseBanner.append(pauseTitle, pauseSubtitle);

    const pauseLayout = document.createElement('div');
    pauseLayout.className = 'bts-pause-layout';

    // Left Column: Pause Controls
    const pauseActions = document.createElement('div');
    pauseActions.className = 'bts-pause-actions';

    this.pauseResumeBtn = document.createElement('button');
    this.pauseResumeBtn.type = 'button';
    this.pauseResumeBtn.className = 'bts-btn bts-btn-primary-green';
    this.pauseResumeBtn.textContent = '▶ Resume Shift';
    this.pauseResumeBtn.addEventListener('click', () => {
      this.callbacks.onTogglePause?.();
    });

    this.pauseArmCirclesBtn = document.createElement('button');
    this.pauseArmCirclesBtn.type = 'button';
    this.pauseArmCirclesBtn.className = 'bts-btn bts-btn-pause-option';
    this.pauseArmCirclesBtn.textContent = '🎯 Arm Range Circles: ON';
    this.pauseArmCirclesBtn.addEventListener('click', () => {
      this.callbacks.onToggleArmRangeCircles?.();
    });

    this.pauseBloodGoreBtn = document.createElement('button');
    this.pauseBloodGoreBtn.type = 'button';
    this.pauseBloodGoreBtn.className = 'bts-btn bts-btn-pause-option';
    this.pauseBloodGoreBtn.textContent = '🩸 Blood & Gore: OFF';
    this.pauseBloodGoreBtn.addEventListener('click', () => {
      this.callbacks.onToggleBloodAndGore?.();
    });

    this.pauseMuteBtn = document.createElement('button');
    this.pauseMuteBtn.type = 'button';
    this.pauseMuteBtn.className = 'bts-btn bts-btn-pause-option';
    this.pauseMuteBtn.textContent = '🔊 Mute Audio';
    this.pauseMuteBtn.addEventListener('click', () => {
      this.callbacks.onToggleMute?.();
    });

    this.pauseBloomBtn = document.createElement('button');
    this.pauseBloomBtn.type = 'button';
    this.pauseBloomBtn.className = 'bts-btn bts-btn-pause-option';
    this.pauseBloomBtn.textContent = '✨ Bloom: ON';
    this.pauseBloomBtn.addEventListener('click', () => {
      this.callbacks.onToggleBloom?.();
    });

    this.pauseGraphicsBtn = document.createElement('button');
    this.pauseGraphicsBtn.type = 'button';
    this.pauseGraphicsBtn.className = 'bts-btn bts-btn-pause-option';
    this.pauseGraphicsBtn.textContent = '🖥 Graphics: LOW (Max FPS)';
    this.pauseGraphicsBtn.addEventListener('click', () => {
      this.callbacks.onCycleGraphicsQuality?.();
    });

    this.pauseFpsBtn = document.createElement('button');
    this.pauseFpsBtn.type = 'button';
    this.pauseFpsBtn.className = 'bts-btn bts-btn-pause-option';
    this.pauseFpsBtn.textContent = '📊 FPS Counter: OFF';
    this.pauseFpsBtn.addEventListener('click', () => {
      this.callbacks.onToggleFpsCounter?.();
    });

    this.pauseMainMenuBtn = document.createElement('button');
    this.pauseMainMenuBtn.type = 'button';
    this.pauseMainMenuBtn.className = 'bts-btn bts-btn-chaos';
    this.pauseMainMenuBtn.textContent = '🏠 Return to Main Menu';
    this.pauseMainMenuBtn.addEventListener('click', () => {
      this.callbacks.onReturnToMainMenu?.();
    });

    pauseActions.append(
      this.pauseResumeBtn,
      this.pauseGraphicsBtn,
      this.pauseFpsBtn,
      this.pauseArmCirclesBtn,
      this.pauseBloodGoreBtn,
      this.pauseMuteBtn,
      this.pauseBloomBtn,
      this.pauseMainMenuBtn,
    );

    // Right Column: Huge Interactive Neighbourhood Map Canvas (700x560) + Waypoint Controls + Legend
    const pauseMapPanel = document.createElement('div');
    pauseMapPanel.className = 'bts-pause-map-panel';

    const pauseMapHead = document.createElement('div');
    pauseMapHead.className = 'bts-pause-map-head';
    this.pauseMapTitleEl = document.createElement('span');
    this.pauseMapTitleEl.textContent = '🗺️ NEIGHBOURHOOD MAP';
    this.pauseMapBinsEl = document.createElement('span');
    this.pauseMapBinsEl.className = 'bts-pause-map-bins';
    this.pauseMapBinsEl.textContent = 'Bins: 0 / 0';
    pauseMapHead.append(this.pauseMapTitleEl, this.pauseMapBinsEl);

    this.pauseMapCanvas = document.createElement('canvas');
    this.pauseMapCanvas.className = 'bts-pause-map-canvas';
    const pauseMapDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.pauseMapCanvas.width = Math.round(700 * pauseMapDpr);
    this.pauseMapCanvas.height = Math.round(560 * pauseMapDpr);
    this.pauseMapCtx = this.pauseMapCanvas.getContext('2d');
    if (this.pauseMapCtx) {
      this.pauseMapCtx.scale(pauseMapDpr, pauseMapDpr);
    }

    // Interactive click-to-place / click-pin-to-clear Waypoint
    this.pauseMapCanvas.addEventListener('click', (e: MouseEvent) => {
      if (!this.lastMinimapData) return;
      const rect = this.pauseMapCanvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const xform = this.getFullMapTransform(this.lastMinimapData);
      const px = ((e.clientX - rect.left) / rect.width) * xform.width;
      const py = ((e.clientY - rect.top) / rect.height) * xform.height;

      const existing = this.lastMinimapData.waypoint;
      if (existing) {
        const wpX = xform.toMapX(existing.x);
        const wpY = xform.toMapY(existing.z);
        if (Math.hypot(px - wpX, py - wpY) <= 16) {
          this.callbacks.onSetWaypoint?.(null);
          this.lastMinimapData = { ...this.lastMinimapData, waypoint: null };
          this.pauseClearWaypointBtn.disabled = true;
          const clickNow = performance.now();
          this.lastPauseMapDrawMs = clickNow;
          this.drawFullMap(this.lastMinimapData, clickNow);
          return;
        }
      }

      const isAlien = Boolean(
        this.lastMinimapData.onAlienPlanet &&
          this.lastMinimapData.alienPlanetHalfExtent !== undefined
      );
      const cx = isAlien ? (this.lastMinimapData.alienPlanetCenterX ?? 0) : 0;
      const cz = isAlien ? (this.lastMinimapData.alienPlanetCenterZ ?? -560) : 0;
      const maxExt = Math.max(
        10,
        isAlien
          ? (this.lastMinimapData.alienPlanetHalfExtent ?? 84)
          : this.lastMinimapData.worldHalfExtent
      );
      const wx = Math.max(cx - maxExt, Math.min(cx + maxExt, xform.toWorldX(px)));
      const wz = Math.max(cz - maxExt, Math.min(cz + maxExt, xform.toWorldZ(py)));
      const nextWp = { x: wx, z: wz };
      this.callbacks.onSetWaypoint?.(nextWp);
      this.lastMinimapData = { ...this.lastMinimapData, waypoint: nextWp };
      this.pauseClearWaypointBtn.disabled = false;
      const clickNow = performance.now();
      this.lastPauseMapDrawMs = clickNow;
      this.drawFullMap(this.lastMinimapData, clickNow);
    });

    // Right-click map to clear active Waypoint
    this.pauseMapCanvas.addEventListener('contextmenu', (e: MouseEvent) => {
      e.preventDefault();
      if (!this.lastMinimapData) return;
      this.callbacks.onSetWaypoint?.(null);
      this.lastMinimapData = { ...this.lastMinimapData, waypoint: null };
      this.pauseClearWaypointBtn.disabled = true;
      const clickNow = performance.now();
      this.lastPauseMapDrawMs = clickNow;
      this.drawFullMap(this.lastMinimapData, clickNow);
    });

    const pauseMapToolbar = document.createElement('div');
    pauseMapToolbar.className = 'bts-pause-map-toolbar';

    const pauseMapHint = document.createElement('span');
    pauseMapHint.className = 'bts-pause-map-hint';
    pauseMapHint.textContent =
      '📍 Click anywhere on the map to place/move a Waypoint (right-click or click pin to clear)';

    this.pauseClearWaypointBtn = document.createElement('button');
    this.pauseClearWaypointBtn.type = 'button';
    this.pauseClearWaypointBtn.className = 'bts-btn-clear-waypoint';
    this.pauseClearWaypointBtn.textContent = '✖ Clear Waypoint';
    this.pauseClearWaypointBtn.disabled = true;
    this.pauseClearWaypointBtn.addEventListener('click', () => {
      this.callbacks.onSetWaypoint?.(null);
      if (this.lastMinimapData) {
        this.lastMinimapData = { ...this.lastMinimapData, waypoint: null };
        this.drawFullMap(this.lastMinimapData, performance.now());
      }
      this.pauseClearWaypointBtn.disabled = true;
    });

    pauseMapToolbar.append(pauseMapHint, this.pauseClearWaypointBtn);

    const pauseMapLegend = document.createElement('div');
    pauseMapLegend.className = 'bts-pause-map-legend';
    const legendItems: Array<{ dotColor?: string; icon?: string; label: string }> = [
      { dotColor: '#a3e635', label: 'Uncollected Bin' },
      { dotColor: '#94a3b8', label: 'Collected' },
      { icon: '📍', label: 'Waypoint' },
      { icon: '🔵D', label: 'Depot' },
      { icon: '♻', label: 'Tip' },
      { icon: '🛡️P', label: 'Police' },
      { icon: '⛽', label: 'Servo' },
      { dotColor: '#ef4444', label: 'Cop Car' },
      { icon: '🟡▲', label: 'You' },
      { icon: '🟩T', label: 'Truck' },
    ];
    for (const item of legendItems) {
      const span = document.createElement('span');
      span.className = 'bts-legend-item';
      if (item.dotColor) {
        const dot = document.createElement('span');
        dot.className = 'bts-legend-dot';
        dot.style.background = item.dotColor;
        span.append(dot, document.createTextNode(item.label));
      } else {
        span.textContent = `${item.icon} ${item.label}`;
      }
      pauseMapLegend.appendChild(span);
    }

    pauseMapPanel.append(pauseMapHead, this.pauseMapCanvas, pauseMapToolbar, pauseMapLegend);
    pauseLayout.append(pauseActions, pauseMapPanel);
    pauseCard.append(pauseBanner, pauseLayout);
    this.pauseBackdropEl.appendChild(pauseCard);
    this.container.appendChild(this.pauseBackdropEl);

    // Prevent mouse-wheel scrolling inside any open modal from bubbling to window camera-zoom listeners
    const stopModalWheelBubble = (e: WheelEvent): void => {
      e.stopPropagation();
    };
    for (const backdrop of [
      this.modalBackdropEl,
      this.tipBackdropEl,
      this.shopBackdropEl,
      this.depotBackdropEl,
      this.wardrobeBackdropEl,
      this.pauseBackdropEl,
    ]) {
      backdrop.addEventListener('wheel', stopModalWheelBubble, { passive: true });
    }

    // Mount into host root
    this.rootElement.appendChild(this.container);

    // Tab shortcut to toggle Shift Checklist + Escape to close standalone Change Room modal
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        this.toggleChecklist();
      } else if (e.key === 'Escape' && this.wardrobeModalOpen) {
        e.preventDefault();
        this.closeWardrobeModal();
        this.callbacks.onCloseWardrobe?.();
      }
    };
    window.addEventListener('keydown', this.onKeyDown);
  }

  public update(state: GameHudState): void {
    // 1. Cash counter + pop animation on increase
    const cashRounded = Math.round(state.cash);
    if (cashRounded !== this.lastCash) {
      this.cashValueEl.textContent = formatMoney(cashRounded);
      if (cashRounded > this.lastCash) {
        this.cashValueEl.classList.remove('pop');
        // Force reflow so rapid cash gains re-trigger animation cleanly
        void this.cashValueEl.offsetWidth;
        this.cashValueEl.classList.add('pop');
      }
      this.lastCash = cashRounded;
    }

    // 1b. Red Debt Badge next to Cash counter (shown whenever debt > 0)
    const debtRounded = Math.max(0, Math.round(state.debt ?? 0));
    if (debtRounded !== this.lastDebt) {
      this.lastDebt = debtRounded;
      if (debtRounded > 0) {
        this.debtBadgeEl.textContent = `DEBT: -${formatMoney(debtRounded)}`;
        this.debtBadgeEl.classList.add('visible');
      } else {
        this.debtBadgeEl.classList.remove('visible');
      }
    }

    // 1b-ii. Shift Clock Pill (always visible in top-left bar!)
    const clockText = state.shiftClockLabel || '🌅 6:00 AM';
    const clockMode = state.tipClosedForNight ? 'night' : state.timeOfDay;
    const clockSig = `${clockText}|${clockMode}|${state.tipClosedForNight ? 1 : 0}`;
    if (clockSig !== this.lastClockSig) {
      this.lastClockSig = clockSig;
      this.clockPillEl.textContent = state.tipClosedForNight
        ? `${clockText} • CURFEW`
        : clockText;
      this.clockPillEl.className =
        clockMode === 'night'
          ? 'bts-clock-pill mode-night'
          : clockMode === 'sunset'
            ? 'bts-clock-pill mode-sunset'
            : 'bts-clock-pill';
    }

    // 1c. Progressive Drunk Screen Overlay & Status Pill
    this.updateDrunkVisuals(state.drunkLevel ?? 0, Boolean(state.isVomiting));

    // 1c-ii. Radiation Screen Filter (TV static grain + green-amber vignette) & Geiger Warning Pill
    this.updateRadiationVisuals(
      state.radiationLevel ?? 0,
      Boolean(state.geigerActive),
      state.equippedOutfit,
    );

    // 1d. Indoor Activity Pose Hint Pill
    const actLabel = state.indoorActivityLabel ?? '';
    if (actLabel !== this.lastActivityLabel) {
      this.lastActivityLabel = actLabel;
      if (actLabel) {
        this.activityPillEl.textContent = `🪑 ${actLabel} • Move / [Space] to stand up`;
        this.activityPillEl.classList.add('visible');
      } else {
        this.activityPillEl.classList.remove('visible');
      }
    }

    // 2. Audio mute button
    if (state.audioMuted !== this.lastAudioMuted) {
      this.lastAudioMuted = state.audioMuted;
      this.muteBtn.classList.toggle('muted', state.audioMuted);
      this.muteBtn.textContent = state.audioMuted ? '🔇' : '🔊';
      this.muteBtn.setAttribute('aria-label', state.audioMuted ? 'Unmute audio' : 'Mute audio');
    }

    // 2b. On-screen FPS Counter Pill (zero unnecessary DOM writes)
    const showFps = Boolean(state.showFpsCounter);
    if (showFps !== this.lastFpsVisible) {
      this.lastFpsVisible = showFps;
      this.fpsPillEl.classList.toggle('visible', showFps);
    }
    if (showFps) {
      const hasFps = typeof state.fps === 'number' && Number.isFinite(state.fps);
      const roundedFps = hasFps ? Math.max(0, Math.round(state.fps!)) : -1;
      const qualityTag = formatFpsQualityTag(state.graphicsQuality);
      const fpsText =
        roundedFps >= 0
          ? `${roundedFps} FPS • ${qualityTag}`
          : `-- FPS • ${qualityTag}`;
      if (fpsText !== this.lastFpsText) {
        this.lastFpsText = fpsText;
        this.fpsPillEl.textContent = fpsText;
      }
      const tier: 'good' | 'mid' | 'low' =
        roundedFps < 0 || roundedFps >= 50
          ? 'good'
          : roundedFps >= 30
            ? 'mid'
            : 'low';
      if (tier !== this.lastFpsTier) {
        this.lastFpsTier = tier;
        this.fpsPillEl.classList.toggle('fps-good', tier === 'good');
        this.fpsPillEl.classList.toggle('fps-mid', tier === 'mid');
        this.fpsPillEl.classList.toggle('fps-low', tier === 'low');
      }
    }

    // 3. Menace meter & dynamic title
    const menaceClamped = Math.max(0, Math.min(100, Math.round(state.menace)));
    if (menaceClamped !== this.lastMenace) {
      this.lastMenace = menaceClamped;
      this.menaceFillEl.style.width = `${menaceClamped}%`;
      this.menacePctEl.textContent = `${menaceClamped}%`;
      const menaceRank = getMenaceTitle(menaceClamped);
      if (menaceRank !== this.lastMenaceRank) {
        this.lastMenaceRank = menaceRank;
        this.menaceRankEl.textContent = menaceRank;
      }
    }

    // 3b. Bin Truck Durability Bar, Worker On-Foot HP + Stamina Bar & Stealth Hidden Badge
    this.updateTruckDurability(state);
    this.updateHealthAndStealth(state);

    // 4. Speedometer, Turbo Boost gauge & status badges
    const speedRounded = Math.round(Math.abs(state.speedKmh));
    if (speedRounded !== this.lastSpeedKmh) {
      this.lastSpeedKmh = speedRounded;
      this.speedNumEl.textContent = `${speedRounded}`;
    }
    if (state.isReversing !== this.lastIsReversing) {
      this.lastIsReversing = state.isReversing;
      this.revBadgeEl.classList.toggle('visible', state.isReversing);
    }
    if (state.cameraMode !== this.lastCameraMode) {
      this.lastCameraMode = state.cameraMode;
      this.armCamBadgeEl.classList.toggle('visible', state.cameraMode === 'arm');
    }
    if (state.isMechMode !== this.lastIsMechMode) {
      this.lastIsMechMode = state.isMechMode;
      this.mechBadgeEl.classList.toggle('visible', state.isMechMode);
    }
    if (state.isSubmerged !== this.lastIsSubmerged) {
      this.lastIsSubmerged = state.isSubmerged;
      this.submergedBadgeEl.classList.toggle('visible', state.isSubmerged);
    }
    const showSwimming = state.isOnFoot && state.isSwimming;
    if (showSwimming !== this.lastIsSwimming) {
      this.lastIsSwimming = showSwimming;
      this.swimmingBadgeEl.classList.toggle('visible', showSwimming);
    }

    if (state.hasTurboBoost !== this.lastBoostCardVisible) {
      this.lastBoostCardVisible = state.hasTurboBoost;
      this.boostCardEl.style.display = state.hasTurboBoost ? '' : 'none';
    }

    const boostRounded = Math.max(0, Math.min(100, Math.round(state.boostLevel)));
    if (boostRounded !== this.lastBoostLevel) {
      this.lastBoostLevel = boostRounded;
      this.boostPctEl.textContent = `${boostRounded}%`;
      this.boostFillEl.style.width = `${boostRounded}%`;
    }
    if (state.isBoosting !== this.lastIsBoosting) {
      this.lastIsBoosting = state.isBoosting;
      this.boostCardEl.classList.toggle('boosting', state.isBoosting);
    }

    // 4b. Mech Jetpack Fuel Bar (when in Mech mode with Jetpack unlocked)
    const showJetpack = state.isMechMode && state.mechJetpackUnlocked;
    const jpFuel = Math.max(0, Math.min(100, Math.round(state.mechJetpackFuel)));
    const jpSig = showJetpack ? `1|${jpFuel}|${state.gamepadConnected ? 1 : 0}` : '0';
    if (jpSig !== this.lastJetpackSig) {
      this.lastJetpackSig = jpSig;
      this.jetpackCardEl.classList.toggle('visible', showJetpack);
      if (showJetpack) {
        this.jetpackLabelEl.textContent = state.gamepadConnected
          ? '🚀 MECH JETPACK [LB]'
          : '🚀 MECH JETPACK [F]';
        this.jetpackPctEl.textContent = `${jpFuel}%`;
        this.jetpackFillEl.style.width = `${jpFuel}%`;
      }
    }

    // 4c. On-Foot Radio Sky-Drop Hint Pill
    const showRadioDrop = state.isOnFoot && state.radioDropUnlocked;
    const dropCooldownSec = Math.ceil(Math.max(0, state.radioDropCooldown));
    const dropSig = showRadioDrop
      ? `1|${dropCooldownSec}|${state.gamepadConnected ? 1 : 0}`
      : '0';
    if (dropSig !== this.lastRadioDropSig) {
      this.lastRadioDropSig = dropSig;
      this.radioDropPillEl.classList.toggle('visible', showRadioDrop);
      if (showRadioDrop) {
        if (dropCooldownSec > 0) {
          this.radioDropPillEl.classList.add('cooling');
          this.radioDropPillEl.textContent = `📡 SKY-DROP COOLING: ${dropCooldownSec}s`;
        } else {
          const dropKey = state.gamepadConnected ? 'B' : 'R';
          this.radioDropPillEl.classList.remove('cooling');
          this.radioDropPillEl.textContent = `📡 [${dropKey}] RADIO SKY-DROP TRUCK!`;
        }
      }
    }

    // 5. Servo-Tendril Beam/Multi-Arm/Quad Spider HUD + Hopper manifest pill + wood chipper pill + fill gauge
    this.updateServoHud(state);
    this.updateHopperManifest(state.hopperManifest);

    const showChipperPill =
      state.woodChipperUnlocked &&
      !state.isOnFoot &&
      !state.isMechMode &&
      !state.drivingVehicleLabel;
    const chipperSig = showChipperPill
      ? `1|${state.woodChipperActive ? 1 : 0}|${state.gamepadConnected ? 1 : 0}`
      : '0';
    if (chipperSig !== this.lastChipperSig) {
      this.lastChipperSig = chipperSig;
      this.chipperPillEl.classList.toggle('visible', showChipperPill);
      if (showChipperPill) {
        const chipperKey = state.gamepadConnected ? 'D-Pad →' : 'X';
        this.chipperPillEl.classList.toggle('active', state.woodChipperActive);
        this.chipperPillEl.textContent = state.woodChipperActive
          ? `⚙️ CHIPPER ON — SHREDDING! [${chipperKey}]`
          : `⚙️ CHIPPER OFF [${chipperKey}]`;
      } else {
        this.chipperPillEl.classList.remove('active');
      }
    }

    const fillClamped = Math.max(0, Math.min(100, Math.round(state.hopperFill)));
    if (fillClamped !== this.lastHopperFill) {
      this.lastHopperFill = fillClamped;
      this.hopperPctEl.textContent = `${fillClamped}%`;
      this.hopperFillEl.style.width = `${fillClamped}%`;
      this.hopperFillEl.classList.toggle('level-warn', fillClamped >= 55 && fillClamped < 80);
      this.hopperFillEl.classList.toggle('level-full', fillClamped >= 80);
    }

    const floorClamped = Math.max(0, Math.min(fillClamped, Math.round(state.compactedFloor)));
    if (floorClamped !== this.lastCompactedFloor) {
      this.lastCompactedFloor = floorClamped;
      this.hopperFloorEl.style.width = `${floorClamped}%`;
      this.hopperFloorEl.classList.toggle('empty', floorClamped <= 0);
    }

    // 5b. Super Compactor Density Sub-Bar & Black Hole Singularity Warnings (Tier 3 ONLY!)
    const showDensity = state.compactorTier >= 3;
    const densityRounded = Math.max(0, Math.min(100, Math.round(state.compactedDensity)));
    const densityWidth = densityRounded;
    const densityTier =
      densityRounded >= 75 ? 'magenta' : densityRounded >= 40 ? 'violet' : 'cyan';
    const densitySig = showDensity ? `1|${densityRounded}|${densityTier}` : '0';
    if (densitySig !== this.lastDensitySig) {
      this.lastDensitySig = densitySig;
      this.densityWrapEl.classList.toggle('visible', showDensity);
      if (showDensity) {
        this.densityValEl.textContent = `Density: ${densityRounded}%`;
        this.densityFillEl.style.width = `${densityWidth}%`;
        this.densityFillEl.className =
          densityTier === 'cyan'
            ? 'bts-density-fill'
            : `bts-density-fill tier-${densityTier}`;
      }
    }

    let singularityMode: 'none' | 'high' | 'critical' = 'none';
    if (state.compactorTier >= 3) {
      if (densityRounded >= 85) {
        singularityMode = 'critical';
      } else if (densityRounded >= 65) {
        singularityMode = 'high';
      }
    }
    if (singularityMode !== this.lastSingularitySig) {
      this.lastSingularitySig = singularityMode;
      if (singularityMode === 'critical') {
        this.singularityWarnEl.textContent =
          '🕳️ CRITICAL DENSITY! Next Compact = BLACK HOLE!';
        this.singularityWarnEl.className = 'bts-singularity-warn visible level-critical';
      } else if (singularityMode === 'high') {
        this.singularityWarnEl.textContent =
          '⚠️ HIGH DENSITY — Approaching Singularity!';
        this.singularityWarnEl.className = 'bts-singularity-warn visible level-high';
      } else {
        this.singularityWarnEl.className = 'bts-singularity-warn';
      }
    }

    // 5c. Active Black Hole Countdown Banner (Top-Center)
    const showBlackHoleBanner = state.blackHoleInHopper;
    const bhCountdownText = Math.max(0, state.blackHoleCountdown).toFixed(1);
    const bhSig = showBlackHoleBanner ? `1|${bhCountdownText}` : '0';
    if (bhSig !== this.lastBlackHoleSig) {
      this.lastBlackHoleSig = bhSig;
      if (showBlackHoleBanner) {
        this.blackHoleBannerEl.textContent = `🕳️ BLACK HOLE IN HOPPER! PRESS [Shift+Q] / [LB+X] TO EJECT! (${bhCountdownText}s)`;
        this.blackHoleBannerEl.classList.add('visible');
      } else {
        this.blackHoleBannerEl.classList.remove('visible');
      }
    }

    let compactAlertMode = 'none';
    if (state.isFullyCompacted && state.hopperFill >= 85) {
      compactAlertMode = 'packed';
    } else if (state.hopperFill >= 75 && !state.isFullyCompacted) {
      compactAlertMode = state.gamepadConnected ? 'compact-gp' : 'compact-kb';
    }
    if (compactAlertMode !== this.lastCompactAlertMode) {
      this.lastCompactAlertMode = compactAlertMode;
      if (compactAlertMode === 'packed') {
        this.compactAlertEl.textContent = 'PACKED SOLID! GO TO TIP!';
        this.compactAlertEl.classList.add('visible', 'packed-solid');
      } else if (compactAlertMode === 'compact-gp') {
        this.compactAlertEl.textContent = 'PRESS B TO COMPACT!';
        this.compactAlertEl.classList.add('visible');
        this.compactAlertEl.classList.remove('packed-solid');
      } else if (compactAlertMode === 'compact-kb') {
        this.compactAlertEl.textContent = 'PRESS R TO COMPACT!';
        this.compactAlertEl.classList.add('visible');
        this.compactAlertEl.classList.remove('packed-solid');
      } else {
        this.compactAlertEl.classList.remove('visible', 'packed-solid');
      }
    }

    // 6. Driving Borrowed Vehicle Banner, Police Pursuit Banner, Arrest Pull-Out Progress Bar & Live Chaos Combo Meter
    const isDrivingBorrowedCar = Boolean(state.drivingVehicleLabel);
    const drivingBannerSig = state.drivingVehicleLabel
      ? `${state.drivingVehicleLabel}|${state.isDrivingPoliceCar ? 1 : 0}|${state.policeSirenOn ? 1 : 0}|${state.gamepadConnected ? 1 : 0}`
      : '';
    if (drivingBannerSig !== this.lastDrivingBannerSig) {
      this.lastDrivingBannerSig = drivingBannerSig;
      if (state.drivingVehicleLabel) {
        const exitKey = state.gamepadConnected ? 'D-UP' : 'G';
        const sirenKey = state.gamepadConnected ? 'RB' : 'H';
        const sirenPart = state.isDrivingPoliceCar
          ? ` • [${sirenKey}] Siren ${state.policeSirenOn ? 'ON 🚨' : 'OFF'}`
          : '';
        this.drivingBannerEl.textContent = `🚗 DRIVING: ${state.drivingVehicleLabel} • [${exitKey}] Exit Car${sirenPart}`;
        this.drivingBannerEl.classList.add('visible');
        this.drivingBannerEl.classList.toggle(
          'siren-active',
          state.isDrivingPoliceCar && state.policeSirenOn,
        );
      } else {
        this.drivingBannerEl.classList.remove('visible', 'siren-active');
      }
    }

    // Smooth interior transition fade curtain (skip DOM write when 0 and already 0)
    const fadeAlpha = Math.max(0, Math.min(1, state.interiorFadeAlpha ?? 0));
    if (fadeAlpha !== 0 || this.lastInteriorFadeAlpha !== 0) {
      if (
        Math.abs(fadeAlpha - this.lastInteriorFadeAlpha) > 0.002 ||
        (fadeAlpha === 0 && this.lastInteriorFadeAlpha !== 0) ||
        (fadeAlpha === 1 && this.lastInteriorFadeAlpha !== 1)
      ) {
        this.lastInteriorFadeAlpha = fadeAlpha;
        this.interiorFadeEl.style.opacity = fadeAlpha === 0 ? '0' : fadeAlpha.toFixed(3);
      }
    }

    // Cozy Indoor Location Banner (top-center) & subtle outdoor minimap dimming while inside
    const isInsideBuilding = Boolean(state.isInsideBuilding);
    const interiorLabel = isInsideBuilding && state.interiorLabel ? state.interiorLabel : '';
    const interiorBannerSig = interiorLabel
      ? `${interiorLabel}|${state.gamepadConnected ? 1 : 0}`
      : '';
    if (interiorBannerSig !== this.lastInteriorBannerSig) {
      this.lastInteriorBannerSig = interiorBannerSig;
      if (interiorLabel) {
        const exitKey = state.gamepadConnected ? 'A' : 'E';
        this.interiorBannerEl.textContent = `🏠 INSIDE: ${interiorLabel.toUpperCase()} — Press [${exitKey}] at Exit Door to leave`;
        this.interiorBannerEl.classList.add('visible');
      } else {
        this.interiorBannerEl.classList.remove('visible');
      }
    }
    if (isInsideBuilding !== this.lastMinimapIndoorsDim) {
      this.lastMinimapIndoorsDim = isInsideBuilding;
      this.minimapCardEl.classList.toggle('indoors-dim', isInsideBuilding);
    }

    // Alpine Ski Lift Ride, Flyable UFO & Black Ice top-center banners
    const ridingSkiLift = Boolean(state.ridingSkiLift);
    if (ridingSkiLift !== this.lastRidingSkiLift) {
      this.lastRidingSkiLift = ridingSkiLift;
      this.skiLiftBannerEl.classList.toggle('visible', ridingSkiLift);
    }

    const isFlyingUfo = Boolean(state.isFlyingUfo);
    const ufoAlt = Math.max(0, Math.round(state.ufoAltitude ?? 0));
    const ufoFill = Math.max(0, Math.min(100, Math.round(state.ufoCargoFill ?? 0)));
    const ufoCount = Math.max(0, Math.round(state.ufoCargoCount ?? 0));
    const ufoBannerSig = isFlyingUfo ? `1|${ufoAlt}|${ufoFill}|${ufoCount}` : '0';
    if (ufoBannerSig !== this.lastUfoBannerSig) {
      this.lastUfoBannerSig = ufoBannerSig;
      if (isFlyingUfo) {
        this.ufoBannerEl.textContent = `🛸 FLYING SAUCER • ALT ${ufoAlt}m • ABDUCTION BAY ${ufoFill}% (${ufoCount}) • [F] Tractor Beam • [Shift+Q / LB+X] Eject All • [G] Land`;
        this.ufoBannerEl.classList.add('visible');
      } else {
        this.ufoBannerEl.classList.remove('visible');
      }
    }

    const onIce = Boolean(state.onIce);
    if (onIce !== this.lastOnIce) {
      this.lastOnIce = onIce;
      this.iceBannerEl.classList.toggle('visible', onIce);
    }

    // Witness Calling Council Alert Pill
    const witnessCount = Math.max(0, Math.round(state.witnessCallingCount));
    const witnessSig = witnessCount > 0 ? `1:${witnessCount}` : '0';
    if (witnessSig !== this.lastWitnessSig) {
      this.lastWitnessSig = witnessSig;
      if (witnessCount > 0) {
        this.witnessBannerEl.textContent = `📞 WITNESS CALLING COUNCIL! (${witnessCount}) Stop them or Bribe!`;
        this.witnessBannerEl.classList.add('visible');
      } else {
        this.witnessBannerEl.classList.remove('visible');
      }
    }

    // Finite Police Force Indicator / Police Exhausted Badge
    const policeSig = state.policeExhausted
      ? 'exhausted'
      : state.policeActive
        ? `active:${state.policeCount}:${state.policeForceRemaining}/${state.policeForceTotal}`
        : '0';
    if (policeSig !== this.lastPoliceBannerSig) {
      this.lastPoliceBannerSig = policeSig;
      if (state.policeExhausted) {
        this.policeBannerEl.textContent = '🏆 POLICE FORCE EXHAUSTED!';
        this.policeBannerEl.classList.add('visible', 'exhausted');
      } else if (state.policeActive) {
        this.policeBannerEl.textContent = `🚓 POLICE: ${state.policeCount} ACTIVE • ${state.policeForceRemaining}/${state.policeForceTotal} LEFT`;
        this.policeBannerEl.classList.add('visible');
        this.policeBannerEl.classList.remove('exhausted');
      } else {
        this.policeBannerEl.classList.remove('visible', 'exhausted');
      }
    }

    // Prominent Police Arrest Struggle Progress Bar
    const showArrest = state.policeArrestProgress > 0.02;
    const arrestPct = Math.max(0, Math.min(100, Math.round(state.policeArrestProgress * 100)));
    const grabCount = Math.max(1, Math.round(state.policeGrabbingCount));
    const arrestSig = showArrest
      ? `1|${arrestPct}|${state.isOnFoot ? 1 : 0}|${grabCount}`
      : '0';
    if (arrestSig !== this.lastArrestSig) {
      this.lastArrestSig = arrestSig;
      this.arrestCardEl.classList.toggle('visible', showArrest);
      if (showArrest) {
        this.arrestTitleEl.textContent = state.isOnFoot
          ? `🚨 BEING ARRESTED (${grabCount} OFFICER${grabCount > 1 ? 'S' : ''})! PRESS [F] SHOVE / [SHIFT] SPRINT FREE!`
          : '🚨 POLICE PULLING YOU FROM CAB! HIT TURBO [F] OR DRIVE FREE!';
        this.arrestFillEl.style.width = `${arrestPct}%`;
        this.arrestPctEl.textContent = `${arrestPct}%`;
      }
    }

    this.updateComboMeter(state.comboCount, state.comboTimerRatio);

    // 7. Gamepad indicator & dynamic controls strip
    const showChipperHint =
      state.woodChipperUnlocked &&
      !state.isOnFoot &&
      !state.isMechMode &&
      !isDrivingBorrowedCar;
    if (
      state.gamepadConnected !== this.lastGamepadConnected ||
      state.mechUnlocked !== this.lastMechUnlocked ||
      isDrivingBorrowedCar !== this.lastDrivingBorrowedCar ||
      state.isDrivingPoliceCar !== this.lastDrivingPoliceCar ||
      state.hasTurboBoost !== this.lastHasTurboBoost ||
      state.isOnFoot !== this.lastIsOnFoot ||
      showChipperHint !== this.lastShowChipperHint
    ) {
      this.boostLabelEl.textContent = state.gamepadConnected ? 'TURBO [LB]' : 'TURBO [F]';
      this.gamepadPillEl.classList.toggle('visible', state.gamepadConnected);
      this.renderControlsStrip(
        state.gamepadConnected,
        state.mechUnlocked,
        isDrivingBorrowedCar,
        state.isDrivingPoliceCar,
        state.isOnFoot,
        state.hasTurboBoost,
        showChipperHint,
      );
    }

    // 8. Live Canvas Mini-Map / Radar (throttled to ~18 Hz; immediate on first frame)
    if (state.minimap) {
      this.lastMinimapData = state.minimap;
      if (!this.lastMinimapVisible) {
        this.minimapCardEl.classList.add('visible');
        this.lastMinimapVisible = true;
        this.lastMinimapDrawMs = 0;
      }
      const now = performance.now();
      if (this.lastMinimapDrawMs === 0 || now - this.lastMinimapDrawMs >= 55) {
        this.lastMinimapDrawMs = now;
        this.drawMinimap(state.minimap, now);
      }
    } else if (this.lastMinimapVisible) {
      this.lastMinimapData = null;
      this.minimapCardEl.classList.remove('visible');
      this.lastMinimapVisible = false;
    }

    // 9. Bottom-center bribe prompt + change room prompt + wheel bin prompt + context prompt
    const showBribe =
      state.isOnFoot &&
      state.canBribeWitnessCost !== null &&
      state.canBribeWitnessCost > 0;
    const bribeSig = showBribe ? `1:${Math.round(state.canBribeWitnessCost!)}` : '0';
    if (bribeSig !== this.lastBribeSig) {
      this.lastBribeSig = bribeSig;
      if (showBribe) {
        this.bribePromptEl.textContent = `💵 [E] Bribe Witness (${formatMoney(state.canBribeWitnessCost!)})`;
        this.bribePromptEl.classList.add('visible');
      } else {
        this.bribePromptEl.classList.remove('visible');
      }
    }

    const changeRoomText = state.changeRoomPrompt ?? '';
    if (changeRoomText !== this.lastChangeRoomPrompt) {
      this.lastChangeRoomPrompt = changeRoomText;
      if (changeRoomText) {
        this.changeRoomPromptEl.textContent = changeRoomText;
        this.changeRoomPromptEl.classList.add('visible');
      } else {
        this.changeRoomPromptEl.classList.remove('visible');
      }
    }

    const wheelBinText = state.wheelBinPrompt ?? '';
    const isWheeling = Boolean(state.isWheelingBin);
    const wheelBinSig = wheelBinText ? `${wheelBinText}|${isWheeling ? 1 : 0}` : '';
    if (wheelBinSig !== this.lastWheelBinPromptSig) {
      this.lastWheelBinPromptSig = wheelBinSig;
      if (wheelBinText) {
        this.wheelBinPromptEl.textContent = wheelBinText;
        this.wheelBinPromptEl.className = isWheeling
          ? 'bts-secondary-prompt mode-wheelbin is-wheeling visible'
          : 'bts-secondary-prompt mode-wheelbin visible';
      } else {
        this.wheelBinPromptEl.className = 'bts-secondary-prompt mode-wheelbin';
      }
    }

    this.updateContextPrompt(state);

    // 10. Shift Checklist (diffed to prevent DOM thrashing)
    this.updateChecklist(state.objectives);

    // 11. End-of-shift Summary Modal, Tip Dump Modal, Council Depot Modal, Paycheck Modal & Pause Modal
    this.updateShiftSummary(state.shiftSummary);
    this.updateTipDumpModal(state.tipDumpModal);
    this.updateDepotModal(state.depotModal);
    this.updateUpgradeShopModal(state.upgradeShopModal);
    this.updatePauseModal(state);
  }

  public updateSpeechBubbles(bubbles: SpeechBubbleSource[], camera: THREE.Camera): void {
    if (bubbles.length === 0 && this.bubbleEntries.size === 0) {
      return;
    }
    const rect = this.container.getBoundingClientRect();
    const width = rect.width || window.innerWidth;
    const height = rect.height || window.innerHeight;

    const seenIds = new Set<string>();

    for (const source of bubbles) {
      if (source.ttl <= 0) {
        continue;
      }
      seenIds.add(source.id);

      let entry = this.bubbleEntries.get(source.id);
      if (!entry) {
        const wrapper = document.createElement('div');
        wrapper.className = 'bts-bubble-wrap';
        const bubble = document.createElement('div');
        bubble.className = `bts-bubble mood-${source.mood}`;
        const textEl = document.createElement('span');
        textEl.className = 'bts-bubble-text';
        textEl.textContent = source.text;
        bubble.appendChild(textEl);
        wrapper.appendChild(bubble);
        this.bubbleLayer.appendChild(wrapper);

        entry = {
          wrapper,
          bubble,
          textEl,
          mood: source.mood,
          text: source.text,
        };
        this.bubbleEntries.set(source.id, entry);
      } else {
        if (entry.text !== source.text) {
          entry.textEl.textContent = source.text;
          entry.text = source.text;
        }
        if (entry.mood !== source.mood) {
          entry.bubble.className = `bts-bubble mood-${source.mood}`;
          entry.mood = source.mood;
        }
      }

      // Project 3D world position into normalized device coordinates
      this.projVec.copy(source.worldPos).project(camera);

      // Hide if behind camera or past far plane
      if (this.projVec.z > 1 || this.projVec.z < -1) {
        entry.wrapper.style.display = 'none';
        continue;
      }

      const screenX = (this.projVec.x * 0.5 + 0.5) * width;
      const screenY = (-this.projVec.y * 0.5 + 0.5) * height;

      // Cull bubbles well outside the viewport
      if (screenX < -180 || screenX > width + 180 || screenY < -140 || screenY > height + 140) {
        entry.wrapper.style.display = 'none';
        continue;
      }

      const fadeAlpha = source.ttl < 0.35 ? Math.max(0, source.ttl / 0.35) : 1;
      entry.wrapper.style.display = 'block';
      entry.wrapper.style.opacity = fadeAlpha.toFixed(3);
      entry.wrapper.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }

    // Remove expired or missing bubbles cleanly
    for (const [id, entry] of this.bubbleEntries) {
      if (!seenIds.has(id)) {
        entry.wrapper.remove();
        this.bubbleEntries.delete(id);
      }
    }
  }

  public updateWorldPopups(popups: WorldPopupSource[], camera: THREE.Camera): void {
    if (popups.length === 0 && this.popupEntries.size === 0) {
      return;
    }
    const rect = this.container.getBoundingClientRect();
    const width = rect.width || window.innerWidth;
    const height = rect.height || window.innerHeight;

    const seenIds = new Set<string>();

    for (const popup of popups) {
      if (popup.maxAge <= 0 || popup.age >= popup.maxAge) {
        continue;
      }
      seenIds.add(popup.id);

      let entry = this.popupEntries.get(popup.id);
      if (!entry) {
        const wrapper = document.createElement('div');
        wrapper.className = 'bts-world-popup-wrap';
        const textEl = document.createElement('span');
        textEl.className = `bts-world-popup-text color-${popup.color}`;
        textEl.textContent = popup.text;
        wrapper.appendChild(textEl);
        this.popupLayer.appendChild(wrapper);

        entry = {
          wrapper,
          textEl,
          color: popup.color,
          text: popup.text,
        };
        this.popupEntries.set(popup.id, entry);
      } else {
        if (entry.text !== popup.text) {
          entry.textEl.textContent = popup.text;
          entry.text = popup.text;
        }
        if (entry.color !== popup.color) {
          entry.textEl.className = `bts-world-popup-text color-${popup.color}`;
          entry.color = popup.color;
        }
      }

      const progress = Math.max(0, Math.min(1, popup.age / popup.maxAge));

      // Project 3D world position with upward drift so popups rise cleanly into view
      this.projVec.copy(popup.worldPos);
      this.projVec.y += progress * 1.35;
      this.projVec.project(camera);

      if (this.projVec.z > 1 || this.projVec.z < -1) {
        entry.wrapper.style.display = 'none';
        continue;
      }

      const screenX = (this.projVec.x * 0.5 + 0.5) * width;
      const screenY = (-this.projVec.y * 0.5 + 0.5) * height - progress * 34;

      if (screenX < -200 || screenX > width + 200 || screenY < -140 || screenY > height + 140) {
        entry.wrapper.style.display = 'none';
        continue;
      }

      // Punchy arcade pop-in scale on spawn, settling to 1.0
      let scale = 1;
      if (progress < 0.14) {
        const p = progress / 0.14;
        scale = 0.5 + p * 0.82; // 0.50 -> 1.32
      } else if (progress < 0.3) {
        const p = (progress - 0.14) / 0.16;
        scale = 1.32 - p * 0.32; // 1.32 -> 1.00
      }

      // Smooth fade-out near end of life
      const alpha = progress > 0.58 ? Math.max(0, 1 - (progress - 0.58) / 0.42) : 1;

      entry.wrapper.style.display = 'block';
      entry.wrapper.style.opacity = alpha.toFixed(3);
      entry.wrapper.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
    }

    // Remove expired or missing popups cleanly
    for (const [id, entry] of this.popupEntries) {
      if (!seenIds.has(id)) {
        entry.wrapper.remove();
        this.popupEntries.delete(id);
      }
    }
  }

  public showToast(text: string, variant: 'cash' | 'menace' | 'info' = 'info'): void {
    // Keep stack tidy during high-chaos combos
    while (this.toastStackEl.children.length >= MAX_VISIBLE_TOASTS) {
      this.toastStackEl.firstElementChild?.remove();
    }

    const toast = document.createElement('div');
    toast.className = `bts-toast variant-${variant}`;
    toast.textContent = text;
    this.toastStackEl.appendChild(toast);

    const leaveTimer = window.setTimeout(() => {
      this.activeToastTimers.delete(leaveTimer);
      toast.classList.add('leaving');
      const removeTimer = window.setTimeout(() => {
        this.activeToastTimers.delete(removeTimer);
        toast.remove();
      }, 360);
      this.activeToastTimers.add(removeTimer);
    }, 2400);

    this.activeToastTimers.add(leaveTimer);
  }

  public hideAudioPrompt(): void {
    this.audioBannerEl.classList.add('hidden');
  }

  public toggleChecklist(): void {
    this.checklistCollapsed = !this.checklistCollapsed;
    this.clipboardEl.classList.toggle('collapsed', this.checklistCollapsed);
    this.checklistToggleLabelEl.textContent = this.checklistCollapsed ? 'TAB ▸' : 'TAB ▾';
  }

  public openWardrobeModal(data: WardrobeModalData): void {
    const wasHidden = !this.wardrobeModalOpen;
    this.wardrobeModalOpen = true;
    this.lastWardrobeSig = '';
    this.updateWardrobeModal(data);
    this.wardrobeBackdropEl.classList.add('visible');
    this.syncModalFocus('wardrobe', wasHidden);
  }

  public updateWardrobeModal(data: WardrobeModalData): void {
    const owned = data.ownedOutfits ?? ['default'];
    const equipped = data.equippedOutfit ?? 'default';
    const roomLabel = (data.roomLabel || 'Change Room').trim();
    const sig = `${Math.round(data.bankCash)}|${equipped}|${owned.join(',')}|${roomLabel}`;
    if (sig === this.lastWardrobeSig) {
      return;
    }
    this.lastWardrobeSig = sig;

    const eqDef = getOutfitDefinition(equipped);
    this.wardrobeTitleEl.textContent = `🧥 ${roomLabel.toUpperCase()} — DRIVER WARDROBE`;
    this.wardrobeBankCashEl.textContent = `Banked Cash: ${formatMoney(data.bankCash)}`;
    this.wardrobeEquippedPillEl.textContent = `Wearing: ${eqDef.icon} ${eqDef.name}`;
    this.syncOutfitCards(this.wardrobeOutfitCards, data.bankCash, owned, equipped);
    if (this.wardrobeModalOpen) {
      this.syncModalFocus('wardrobe', false);
    }
  }

  public closeWardrobeModal(): void {
    if (!this.wardrobeModalOpen && !this.wardrobeBackdropEl.classList.contains('visible')) {
      return;
    }
    this.wardrobeModalOpen = false;
    this.lastWardrobeSig = '';
    this.wardrobeBackdropEl.classList.remove('visible');
    if (this.activeModalKind === 'wardrobe') {
      this.clearModalFocus();
    }
  }

  public isWardrobeModalOpen(): boolean {
    return this.wardrobeModalOpen;
  }

  public handleModalGamepad(
    navX: number,
    navY: number,
    confirmPressed: boolean,
    cancelPressed: boolean,
  ): void {
    const activeKind = this.getActiveModalKind();
    if (!activeKind) {
      this.clearModalFocus();
      return;
    }

    const buttons = this.getEnabledModalButtons(activeKind);
    if (buttons.length === 0) {
      this.clearModalFocus();
      return;
    }

    let movedFocus = false;
    if (this.activeModalKind !== activeKind) {
      this.activeModalKind = activeKind;
      this.modalFocusIndex = 0;
      movedFocus = true;
    } else if (this.modalFocusIndex >= buttons.length) {
      this.modalFocusIndex = buttons.length - 1;
    } else if (this.modalFocusIndex < 0) {
      this.modalFocusIndex = 0;
    }

    const step = navX !== 0 ? Math.sign(navX) : navY !== 0 ? Math.sign(navY) : 0;
    if (step !== 0) {
      this.modalFocusIndex = (this.modalFocusIndex + step + buttons.length) % buttons.length;
      movedFocus = true;
    }

    this.applyModalFocus(buttons[this.modalFocusIndex], movedFocus);

    if (confirmPressed) {
      buttons[this.modalFocusIndex]?.click();
      return;
    }

    if (cancelPressed) {
      if (activeKind === 'pause') {
        if (!this.pauseResumeBtn.disabled) {
          this.pauseResumeBtn.click();
        }
      } else if (activeKind === 'tip') {
        if (!this.currentTipClosedForNight) {
          if (this.currentTipAllBins && this.tipSecondaryBtn.style.display !== 'none') {
            this.tipSecondaryBtn.click();
          } else if (!this.currentTipAllBins && !this.tipPrimaryBtn.disabled) {
            this.tipPrimaryBtn.click();
          }
        }
      } else if (activeKind === 'depot') {
        if (!this.depotCloseBtn.disabled) {
          this.depotCloseBtn.click();
        }
      } else if (activeKind === 'wardrobe') {
        if (!this.wardrobeCloseBtn.disabled) {
          this.wardrobeCloseBtn.click();
        }
      } else if (activeKind === 'shop') {
        if (!this.shopNextShiftBtn.disabled) {
          this.shopNextShiftBtn.click();
        }
      } else if (activeKind === 'summary') {
        if (!this.summaryChaosBtn.disabled) {
          this.summaryChaosBtn.click();
        }
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);

    for (const timer of this.activeToastTimers) {
      window.clearTimeout(timer);
    }
    this.activeToastTimers.clear();
    this.bubbleEntries.clear();
    this.popupEntries.clear();
    this.container.remove();
  }

  // ---- Internal Helpers ----

  private injectStyles(): void {
    if (document.getElementById(STYLE_ELEMENT_ID)) {
      return;
    }
    const style = document.createElement('style');
    style.id = STYLE_ELEMENT_ID;
    style.textContent = HUD_CSS;
    document.head.appendChild(style);
  }

  private renderControlsStrip(
    gamepadConnected: boolean,
    mechUnlocked: boolean,
    isDrivingBorrowedCar = false,
    isDrivingPoliceCar = false,
    isOnFoot = false,
    hasTurboBoost = true,
    showChipperHint = false,
  ): void {
    this.lastGamepadConnected = gamepadConnected;
    this.lastMechUnlocked = mechUnlocked;
    this.lastDrivingBorrowedCar = isDrivingBorrowedCar;
    this.lastDrivingPoliceCar = isDrivingPoliceCar;
    this.lastIsOnFoot = isOnFoot;
    this.lastHasTurboBoost = hasTurboBoost;
    this.lastShowChipperHint = showChipperHint;
    this.controlsStripEl.replaceChildren();

    let hints: Array<[string, string]>;
    if (isOnFoot) {
      hints = gamepadConnected
        ? [
            ['LS', 'Move'],
            ['LB', 'Sprint'],
            ['X', 'Shove / Punch'],
            ['A', 'Interact / Bribe'],
            ['D-UP', 'Enter Truck / Car'],
            ['START', 'Menu'],
          ]
        : [
            ['WASD', 'Move'],
            ['SHIFT', 'Sprint'],
            ['F', 'Shove / Punch'],
            ['E', 'Interact / Bribe'],
            ['G', 'Enter Truck / Car'],
            ['ESC', 'Menu'],
          ];
    } else if (isDrivingBorrowedCar) {
      hints = gamepadConnected
        ? [
            ['LS', 'Steer'],
            ['RT/LT', 'Gas/Rev'],
            ['RS', 'Camera'],
            ...(hasTurboBoost ? ([['LB', 'Boost']] as Array<[string, string]>) : []),
            ['RB', isDrivingPoliceCar ? 'Siren' : 'Horn'],
            ['D-UP', 'Exit Car'],
            ['R3', 'Recenter'],
            ['START', 'Menu'],
          ]
        : [
            ['WASD', 'Drive'],
            ['Mouse Drag / Scroll', 'Camera'],
            ['SHIFT', 'Brake'],
            ...(hasTurboBoost ? ([['F', 'Boost']] as Array<[string, string]>) : []),
            ['H', isDrivingPoliceCar ? 'Siren' : 'Horn'],
            ['G', 'Exit Car'],
            ['T', 'Sky'],
            ['V', 'Recenter'],
            ['ESC', 'Menu'],
          ];
    } else {
      hints = gamepadConnected
        ? [
            ['LS', 'Steer'],
            ['RT/LT', 'Gas/Rev'],
            ['RS', 'Camera'],
            ['A', 'Grab'],
            ['X', 'Yeet'],
            ['LB+X', 'Dump / Eject'],
            ['B', 'Compact'],
            ['Y', 'Arm Cam'],
            ['LB', 'Boost'],
            ['RB', 'Horn'],
            ['D-UP', 'On-Foot'],
            ...(mechUnlocked ? ([['D-DN', 'Mech']] as Array<[string, string]>) : []),
            ...(showChipperHint ? ([['D-Pad →', 'Chipper']] as Array<[string, string]>) : []),
            ['R3', 'Recenter'],
            ['START', 'Menu'],
          ]
        : [
            ['WASD', 'Drive'],
            ['Mouse Drag / Scroll', 'Camera'],
            ['SPACE/E', 'Grab'],
            ['Q', 'Yeet'],
            ['Shift+Q', 'Dump / Eject'],
            ['R', 'Compact'],
            ['F', 'Boost'],
            ['H', 'Horn'],
            ['G', 'On-Foot'],
            ...(mechUnlocked ? ([['M', 'Mech']] as Array<[string, string]>) : []),
            ...(showChipperHint ? ([['X', 'Chipper']] as Array<[string, string]>) : []),
            ['C', 'Arm Cam'],
            ['T', 'Sky'],
            ['V', 'Recenter'],
            ['ESC', 'Menu'],
          ];
    }

    for (const [key, label] of hints) {
      const item = document.createElement('span');
      item.className = 'bts-ctrl-item';
      const kbd = document.createElement('span');
      kbd.className = 'bts-kbd';
      kbd.textContent = key;
      item.append(kbd, document.createTextNode(label));
      this.controlsStripEl.appendChild(item);
    }
  }

  private drawMinimap(minimap: MinimapState, nowMs = performance.now()): void {
    const ctx = this.minimapCtx;
    if (!ctx) {
      return;
    }

    const size = 160;
    const pad = 10;
    const onAlien = Boolean(minimap.onAlienPlanet && minimap.alienPlanetHalfExtent !== undefined);
    const originX = onAlien ? (minimap.alienPlanetCenterX ?? 0) : 0;
    const originZ = onAlien ? (minimap.alienPlanetCenterZ ?? -560) : 0;
    const span = Math.max(
      1,
      (onAlien ? (minimap.alienPlanetHalfExtent ?? 84) : minimap.worldHalfExtent) * 2
    );
    const scale = (size - pad * 2) / span;
    const half = size * 0.5;

    const toMapX = (wx: number): number => half + (wx - originX) * scale;
    const toMapY = (wz: number): number => half + (wz - originZ) * scale;

    // 1. Suburban / Desert / Alien Planet backdrop
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = onAlien ? '#20133a' : minimap.securityFenceZ !== undefined ? '#7b4d2c' : '#2d4f38';
    ctx.fillRect(0, 0, size, size);

    if (onAlien) {
      // Planet Xenon-9 glowing obsidian loop & arrival boulevard on minimap
      ctx.save();
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.72)';
      ctx.lineWidth = Math.max(3.5, 11 * scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeRect(
        toMapX(originX - 46),
        toMapY(originZ - 44),
        92 * scale,
        88 * scale
      );
      ctx.beginPath();
      ctx.moveTo(toMapX(originX), toMapY(originZ + 68));
      ctx.lineTo(toMapX(originX), toMapY(originZ));
      ctx.stroke();
      ctx.restore();
    }

    // 1b. Bayside Ocean Coastline (x > oceanShoreX is ocean)
    if (
      minimap.oceanShoreX !== undefined &&
      Number.isFinite(minimap.oceanShoreX)
    ) {
      const shoreMapX = toMapX(minimap.oceanShoreX);
      const sandW = Math.max(5, 16 * scale);
      ctx.fillStyle = '#e5cf93';
      ctx.fillRect(shoreMapX - sandW, 0, sandW, size);

      const oceanGrad = ctx.createLinearGradient(shoreMapX, 0, size, 0);
      oceanGrad.addColorStop(0, '#38bdf8');
      oceanGrad.addColorStop(0.45, '#0284c7');
      oceanGrad.addColorStop(1, '#0c4a6e');
      ctx.fillStyle = oceanGrad;
      ctx.fillRect(shoreMapX, 0, Math.max(0, size - shoreMapX), size);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(shoreMapX, 0);
      ctx.lineTo(shoreMapX, size);
      ctx.stroke();
    }

    // 1c. Alpine Ski Resort Mountain Slope Band (x > alpineSlopeX)
    if (
      minimap.alpineSlopeX !== undefined &&
      Number.isFinite(minimap.alpineSlopeX)
    ) {
      const slopeMapX = toMapX(minimap.alpineSlopeX);
      const slopeW = Math.max(0, size - slopeMapX);

      // Subtle snow-dusted alpine village tint on left + frosty mountain slope on right
      ctx.fillStyle = 'rgba(224, 242, 254, 0.14)';
      ctx.fillRect(0, 0, Math.max(0, slopeMapX), size);

      const slopeGrad = ctx.createLinearGradient(slopeMapX, 0, size, 0);
      slopeGrad.addColorStop(0, '#bae6fd');
      slopeGrad.addColorStop(0.45, '#e0f2fe');
      slopeGrad.addColorStop(1, '#f8fafc');
      ctx.fillStyle = slopeGrad;
      ctx.fillRect(slopeMapX, 0, slopeW, size);

      // Subtle diagonal ski-run lines clipped to mountain slope
      ctx.save();
      ctx.beginPath();
      ctx.rect(slopeMapX, 0, slopeW, size);
      ctx.clip();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
      ctx.lineWidth = 1.1;
      for (let d = -size; d < size + slopeW; d += 14) {
        ctx.beginPath();
        ctx.moveTo(slopeMapX + d, 0);
        ctx.lineTo(slopeMapX + d - 28, size);
        ctx.stroke();
      }
      ctx.restore();

      // Crisp frosty snow-line border
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(slopeMapX, 0);
      ctx.lineTo(slopeMapX, size);
      ctx.stroke();
    }

    // Subtle radar grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let g = 40; g < size; g += 40) {
      ctx.moveTo(g, 0);
      ctx.lineTo(g, size);
      ctx.moveTo(0, g);
      ctx.lineTo(size, g);
    }
    ctx.stroke();

    // 2. Road grid segments
    ctx.lineCap = 'round';
    for (const seg of minimap.roadSegments) {
      if (onAlien) break;
      const x1 = toMapX(seg.x1);
      const y1 = toMapY(seg.z1);
      const x2 = toMapX(seg.x2);
      const y2 = toMapY(seg.z2);
      const roadW = Math.max(3.5, seg.width * scale);

      // Kerb edge
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = roadW + 1.8;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Asphalt surface
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = roadW;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // 2b. Area 51 Metallic Drive-Through Hangar Footprints (subtle metallic boxes over roads)
    if (minimap.hangars && minimap.hangars.length > 0) {
      ctx.save();
      for (const h of minimap.hangars) {
        const hx = toMapX(h.x);
        const hy = toMapY(h.z);
        const hw = Math.max(8, h.w * scale);
        const hd = Math.max(8, h.d * scale);
        const rx = hx - hw * 0.5;
        const ry = hy - hd * 0.5;
        const r = Math.min(3, hw * 0.22, hd * 0.22);

        ctx.beginPath();
        ctx.roundRect(rx, ry, hw, hd, r);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.34)';
        ctx.fill();
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.8)';
        ctx.stroke();

        // Subtle metallic roof ridge line
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        if (hw >= hd) {
          ctx.moveTo(rx + 2, hy);
          ctx.lineTo(rx + hw - 2, hy);
        } else {
          ctx.moveTo(hx, ry + 2);
          ctx.lineTo(hx, ry + hd - 2);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2c. Area 51 Fortified Security Perimeter Fence Line (bold dashed yellow-and-black border)
    if (
      minimap.securityFenceZ !== undefined &&
      Number.isFinite(minimap.securityFenceZ)
    ) {
      const fy = toMapY(minimap.securityFenceZ);
      ctx.save();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(0, fy);
      ctx.lineTo(size, fy);
      ctx.stroke();

      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2.0;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(0, fy);
      ctx.lineTo(size, fy);
      ctx.stroke();
      ctx.restore();
    }

    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.007);

    // 3. Civic Landmarks: Tip Zone, Sunnyvale School, Suburb Hospital
    // 3a. Tip Zone glowing green diamond
    const tipX = toMapX(minimap.tipX);
    const tipY = toMapY(minimap.tipZ);

    ctx.save();
    ctx.translate(tipX, tipY);
    ctx.beginPath();
    ctx.arc(0, 0, 7.5 + pulse * 2.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(74, 222, 128, ${(0.26 + pulse * 0.2).toFixed(2)})`;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(6, 0);
    ctx.lineTo(0, 6);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fillStyle = '#4ade80';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#052e16';
    ctx.stroke();

    ctx.font = '900 7.5px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#dcfce7';
    ctx.fillText('TIP', 0, 7);
    ctx.restore();

    // 3a2. Council Depot blue 'D' pin
    if (
      minimap.depotX !== undefined &&
      minimap.depotZ !== undefined &&
      Number.isFinite(minimap.depotX) &&
      Number.isFinite(minimap.depotZ)
    ) {
      const depX = toMapX(minimap.depotX);
      const depY = toMapY(minimap.depotZ);
      ctx.save();
      ctx.translate(depX, depY);
      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = '#2563eb';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.font = '900 8px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('D', 0, 0.5);
      ctx.restore();
    }

    // 3a3. Police Station navy 'P' pin
    if (
      minimap.policeStationX !== undefined &&
      minimap.policeStationZ !== undefined &&
      Number.isFinite(minimap.policeStationX) &&
      Number.isFinite(minimap.policeStationZ)
    ) {
      const psX = toMapX(minimap.policeStationX);
      const psY = toMapY(minimap.policeStationZ);
      ctx.save();
      ctx.translate(psX, psY);
      ctx.beginPath();
      ctx.arc(0, 0, 6.8, 0, Math.PI * 2);
      ctx.fillStyle = '#1e3a8a';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#93c5fd';
      ctx.stroke();
      ctx.font = '900 7.8px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('P', 0, 0.5);
      ctx.restore();
    }

    // 3b. Sunnyvale Primary School bright yellow square badge (SCH)
    if (
      minimap.schoolX !== undefined &&
      minimap.schoolZ !== undefined &&
      Number.isFinite(minimap.schoolX) &&
      Number.isFinite(minimap.schoolZ)
    ) {
      const schX = toMapX(minimap.schoolX);
      const schY = toMapY(minimap.schoolZ);

      ctx.save();
      ctx.translate(schX, schY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.5 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(250, 204, 21, ${(0.22 + pulse * 0.16).toFixed(2)})`;
      ctx.fill();

      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#1b1f2a';
      ctx.lineWidth = 1.6;
      ctx.fillRect(-8, -7, 16, 14);
      ctx.strokeRect(-8, -7, 16, 14);

      ctx.font = '900 6.8px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1b1f2a';
      ctx.fillText('SCH', 0, 0.5);
      ctx.restore();
    }

    // 3c. Suburb Hospital crisp white square with bold RED CROSS (+)
    if (
      minimap.hospitalX !== undefined &&
      minimap.hospitalZ !== undefined &&
      Number.isFinite(minimap.hospitalX) &&
      Number.isFinite(minimap.hospitalZ)
    ) {
      const hospX = toMapX(minimap.hospitalX);
      const hospY = toMapY(minimap.hospitalZ);

      ctx.save();
      ctx.translate(hospX, hospY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.5 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.2 + pulse * 0.16).toFixed(2)})`;
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#1b1f2a';
      ctx.lineWidth = 1.6;
      ctx.fillRect(-7, -7, 14, 14);
      ctx.strokeRect(-7, -7, 14, 14);

      // Bold red cross (+)
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-1.8, -4.8, 3.6, 9.6);
      ctx.fillRect(-4.8, -1.8, 9.6, 3.6);
      ctx.restore();
    }

    // 3d. Suburb Servo Pie & Iced Coffee badge (☕)
    if (
      minimap.servoX !== undefined &&
      minimap.servoZ !== undefined &&
      Number.isFinite(minimap.servoX) &&
      Number.isFinite(minimap.servoZ)
    ) {
      const servoX = toMapX(minimap.servoX);
      const servoY = toMapY(minimap.servoZ);

      ctx.save();
      ctx.translate(servoX, servoY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.2 + pulse * 2.0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(34, 211, 238, ${(0.22 + pulse * 0.16).toFixed(2)})`;
      ctx.fill();

      const grad = ctx.createLinearGradient(-7, -7, 7, 7);
      grad.addColorStop(0, '#22d3ee');
      grad.addColorStop(1, '#fb923c');
      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#1b1f2a';
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1b1f2a';
      ctx.fillText('☕', 0, 0.5);
      ctx.restore();
    }

    // 3e. Bayside Lifeguard Safe Beach (🛟)
    if (
      minimap.lifeguardX !== undefined &&
      minimap.lifeguardZ !== undefined &&
      Number.isFinite(minimap.lifeguardX) &&
      Number.isFinite(minimap.lifeguardZ)
    ) {
      const lgX = toMapX(minimap.lifeguardX);
      const lgY = toMapY(minimap.lifeguardZ);

      ctx.save();
      ctx.translate(lgX, lgY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.6 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(251, 146, 60, ${(0.26 + pulse * 0.2).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 7.4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff7ed';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#ea580c';
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🛟', 0, 0.5);
      ctx.restore();
    }

    // 3f. Bayside Taxi Destinations (🏨 / ☕ / 🍹 / 💪), pulsing gold when highlighted
    if (minimap.taxiZones && minimap.taxiZones.length > 0) {
      for (const tz of minimap.taxiZones) {
        const tzX = toMapX(tz.x);
        const tzY = toMapY(tz.z);
        ctx.save();
        ctx.translate(tzX, tzY);

        if (tz.highlighted) {
          ctx.beginPath();
          ctx.arc(0, 0, 9.5 + pulse * 3.0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(250, 204, 21, ${(0.32 + pulse * 0.28).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, 7.8 + pulse * 0.8, 0, Math.PI * 2);
          ctx.fillStyle = '#facc15';
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#1b1f2a';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, 6.4, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = '#f59e0b';
          ctx.stroke();
        }

        ctx.font = '900 8px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tz.badge, 0, 0.5);
        ctx.restore();
      }
    }

    // 3g. Alpine Ski Lift Cable Line (dashed yellow/red cable from lift base up to summit)
    if (
      minimap.skiLiftBaseX !== undefined &&
      minimap.skiLiftBaseZ !== undefined &&
      minimap.summitLodgeX !== undefined &&
      Number.isFinite(minimap.skiLiftBaseX) &&
      Number.isFinite(minimap.skiLiftBaseZ) &&
      Number.isFinite(minimap.summitLodgeX)
    ) {
      const lx1 = toMapX(minimap.skiLiftBaseX);
      const ly1 = toMapY(minimap.skiLiftBaseZ);
      const lx2 = toMapX(minimap.summitLodgeX);
      const ly2 = toMapY(
        minimap.summitLodgeZ !== undefined && Number.isFinite(minimap.summitLodgeZ)
          ? minimap.summitLodgeZ
          : minimap.skiLiftBaseZ,
      );
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(lx1, ly1);
      ctx.lineTo(lx2, ly2);
      ctx.stroke();

      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(lx1, ly1);
      ctx.lineTo(lx2, ly2);
      ctx.stroke();
      ctx.restore();
    }

    // 3h. Alpine Ski Patrol First Aid (red/white +)
    if (
      minimap.skiPatrolX !== undefined &&
      minimap.skiPatrolZ !== undefined &&
      Number.isFinite(minimap.skiPatrolX) &&
      Number.isFinite(minimap.skiPatrolZ)
    ) {
      const spX = toMapX(minimap.skiPatrolX);
      const spY = toMapY(minimap.skiPatrolZ);
      ctx.save();
      ctx.translate(spX, spY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.4 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.24 + pulse * 0.2).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.lineWidth = 1.7;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-1.5, -4.2, 3, 8.4);
      ctx.fillRect(-4.2, -1.5, 8.4, 3);
      ctx.restore();
    }

    // 3i. Alpine Summit Après-Ski Lodge (gold/cyan 🏔)
    if (
      minimap.summitLodgeX !== undefined &&
      minimap.summitLodgeZ !== undefined &&
      Number.isFinite(minimap.summitLodgeX) &&
      Number.isFinite(minimap.summitLodgeZ)
    ) {
      const slX = toMapX(minimap.summitLodgeX);
      const slY = toMapY(minimap.summitLodgeZ);
      ctx.save();
      ctx.translate(slX, slY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.6 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(56, 189, 248, ${(0.28 + pulse * 0.22).toFixed(2)})`;
      ctx.fill();

      const grad = ctx.createLinearGradient(-7, -7, 7, 7);
      grad.addColorStop(0, '#fde047');
      grad.addColorStop(1, '#38bdf8');
      ctx.beginPath();
      ctx.arc(0, 0, 7.4, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#1b1f2a';
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0f172a';
      ctx.fillText('🏔', 0, 0.5);
      ctx.restore();
    }

    // 3j. Alpine Village Hot Choc Chalet (warm amber ☕)
    if (
      minimap.chaletShuttleX !== undefined &&
      minimap.chaletShuttleZ !== undefined &&
      Number.isFinite(minimap.chaletShuttleX) &&
      Number.isFinite(minimap.chaletShuttleZ)
    ) {
      const chX = toMapX(minimap.chaletShuttleX);
      const chY = toMapY(minimap.chaletShuttleZ);
      ctx.save();
      ctx.translate(chX, chY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.4 + pulse * 2.0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(245, 158, 11, ${(0.26 + pulse * 0.2).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#fef3c7';
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1b1f2a';
      ctx.fillText('☕', 0, 0.5);
      ctx.restore();
    }

    // 3k. Alpine Ski Lift Base (bright yellow/red 🚡)
    if (
      minimap.skiLiftBaseX !== undefined &&
      minimap.skiLiftBaseZ !== undefined &&
      Number.isFinite(minimap.skiLiftBaseX) &&
      Number.isFinite(minimap.skiLiftBaseZ)
    ) {
      const lbX = toMapX(minimap.skiLiftBaseX);
      const lbY = toMapY(minimap.skiLiftBaseZ);
      ctx.save();
      ctx.translate(lbX, lbY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.4 + pulse * 2.0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(250, 204, 21, ${(0.28 + pulse * 0.22).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#dc2626';
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1b1f2a';
      ctx.fillText('🚡', 0, 0.5);
      ctx.restore();
    }

    // 3l. Area 51 Secret UFO Launch Pad (glowing cyan/green 🛸)
    if (
      minimap.launchPadX !== undefined &&
      minimap.launchPadZ !== undefined &&
      Number.isFinite(minimap.launchPadX) &&
      Number.isFinite(minimap.launchPadZ)
    ) {
      const lpX = toMapX(minimap.launchPadX);
      const lpY = toMapY(minimap.launchPadZ);
      ctx.save();
      ctx.translate(lpX, lpY);
      ctx.beginPath();
      ctx.arc(0, 0, 9.0 + pulse * 2.6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(34, 211, 238, ${(0.28 + pulse * 0.24).toFixed(2)})`;
      ctx.fill();

      const grad = ctx.createLinearGradient(-7, -7, 7, 7);
      grad.addColorStop(0, '#22d3ee');
      grad.addColorStop(1, '#4ade80');
      ctx.beginPath();
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#052e16';
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#052e16';
      ctx.fillText('🛸', 0, 0.5);
      ctx.restore();
    }

    // 3m. Area 51 Bio-Lab Containment Bunker (amber ☢️)
    if (
      minimap.containmentX !== undefined &&
      minimap.containmentZ !== undefined &&
      Number.isFinite(minimap.containmentX) &&
      Number.isFinite(minimap.containmentZ)
    ) {
      const cbX = toMapX(minimap.containmentX);
      const cbY = toMapY(minimap.containmentZ);
      ctx.save();
      ctx.translate(cbX, cbY);
      ctx.beginPath();
      ctx.arc(0, 0, 8.8 + pulse * 2.4, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(245, 158, 11, ${(0.28 + pulse * 0.22).toFixed(2)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 7.4, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#1b1f2a';
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1b1f2a';
      ctx.fillText('☢️', 0, 0.5);
      ctx.restore();
    }

    // 3n. Area 51 Stargate A & B Portals (🌀)
    const drawMiniArea51Icon = (
      wx: number | undefined,
      wz: number | undefined,
      emoji: string,
      fillColor: string,
      strokeColor: string,
      haloColor: string,
    ): void => {
      if (wx === undefined || wz === undefined || !Number.isFinite(wx) || !Number.isFinite(wz)) {
        return;
      }
      const ix = toMapX(wx);
      const iy = toMapY(wz);
      ctx.save();
      ctx.translate(ix, iy);
      ctx.beginPath();
      ctx.arc(0, 0, 8.6 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = haloColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = strokeColor;
      ctx.stroke();

      ctx.font = '900 8.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(emoji, 0, 0.5);
      ctx.restore();
    };

    if (onAlien) {
      drawMiniArea51Icon(
        minimap.stargateBX,
        minimap.stargateBZ,
        '🌀',
        '#1e1b4b',
        '#22d3ee',
        `rgba(34, 211, 238, ${(0.28 + pulse * 0.24).toFixed(2)})`,
      );
    } else {
      drawMiniArea51Icon(
        minimap.stargateAX,
        minimap.stargateAZ,
        '🌀',
        '#1e1b4b',
        '#22d3ee',
        `rgba(34, 211, 238, ${(0.26 + pulse * 0.22).toFixed(2)})`,
      );
      drawMiniArea51Icon(
        minimap.energyLabX,
        minimap.energyLabZ,
        '⚡',
        '#431407',
        '#fb923c',
        `rgba(251, 146, 60, ${(0.26 + pulse * 0.22).toFixed(2)})`,
      );
      drawMiniArea51Icon(
        minimap.smuggleDropX,
        minimap.smuggleDropZ,
        '🕵️',
        '#581c87',
        '#d8b4fe',
        `rgba(168, 85, 247, ${(0.28 + pulse * 0.22).toFixed(2)})`,
      );
      drawMiniArea51Icon(
        minimap.securityDropX,
        minimap.securityDropZ,
        '🕶️',
        '#0f172a',
        '#38bdf8',
        `rgba(56, 189, 248, ${(0.26 + pulse * 0.2).toFixed(2)})`,
      );
      drawMiniArea51Icon(
        minimap.blackHoleGenX,
        minimap.blackHoleGenZ,
        '🕳️',
        '#2e1065',
        '#e879f9',
        `rgba(217, 70, 239, ${(0.28 + pulse * 0.24).toFixed(2)})`,
      );
      drawMiniArea51Icon(
        minimap.ufoX,
        minimap.ufoZ,
        '🛸',
        '#064e3b',
        '#a3e635',
        `rgba(74, 222, 128, ${(0.3 + pulse * 0.24).toFixed(2)})`,
      );
    }

    // 4. Wheelie bins (emptied faded, remaining bright orange — filtered to active planet!)
    for (const bin of minimap.bins) {
      const binIsAlien = bin.z < -400;
      if (onAlien !== binIsAlien) continue;
      const bx = toMapX(bin.x);
      const by = toMapY(bin.z);
      ctx.beginPath();
      if (bin.emptied) {
        ctx.arc(bx, by, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(203, 213, 225, 0.36)';
        ctx.fill();
      } else {
        ctx.arc(bx, by, 2.7, 0, Math.PI * 2);
        ctx.fillStyle = '#fb923c';
        ctx.fill();
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = '#1b1f2a';
        ctx.stroke();
      }
    }

    // 5. Waiting Side-Job Passengers (school children, patients, swimmers, taxi passengers)
    if (minimap.passengers && minimap.passengers.length > 0) {
      const paxPulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
      for (const pax of minimap.passengers) {
        const px = toMapX(pax.x);
        const py = toMapY(pax.z);

        if (pax.kind === 'school_child') {
          // Pulsing bright yellow dot with dark outline
          ctx.beginPath();
          ctx.arc(px, py, 4.6 + paxPulse * 2.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(250, 204, 21, ${(0.25 + paxPulse * 0.25).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.1 + paxPulse * 0.5, 0, Math.PI * 2);
          ctx.fillStyle = '#fde047';
          ctx.fill();
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = '#1b1f2a';
          ctx.stroke();
        } else if (pax.kind === 'swimmer') {
          // Pulsing orange/white swimmer beacon
          ctx.beginPath();
          ctx.arc(px, py, 4.8 + paxPulse * 2.4, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(251, 146, 60, ${(0.28 + paxPulse * 0.26).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.2 + paxPulse * 0.5, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#fb923c' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = paxPulse > 0.5 ? '#ffffff' : '#ea580c';
          ctx.stroke();
        } else if (pax.kind === 'taxi_passenger') {
          // Bright yellow taxi passenger dot
          ctx.beginPath();
          ctx.arc(px, py, 4.8 + paxPulse * 2.3, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(253, 224, 71, ${(0.3 + paxPulse * 0.26).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.3 + paxPulse * 0.4, 0, Math.PI * 2);
          ctx.fillStyle = '#facc15';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = '#1b1f2a';
          ctx.stroke();
        } else if (pax.kind === 'stranded_skier') {
          // Bright red-white pulsing stranded skier rescue dot
          ctx.beginPath();
          ctx.arc(px, py, 5.2 + paxPulse * 2.6, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(239, 68, 68, ${(0.32 + paxPulse * 0.3).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.4 + paxPulse * 0.6, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#ef4444' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = paxPulse > 0.5 ? '#ffffff' : '#dc2626';
          ctx.stroke();
        } else if (pax.kind === 'vip_skier') {
          // Sparkling gold/cyan pulsing VIP skier dot
          ctx.beginPath();
          ctx.arc(px, py, 5.2 + paxPulse * 2.5, 0, Math.PI * 2);
          ctx.fillStyle =
            paxPulse > 0.5
              ? `rgba(250, 204, 21, ${(0.34 + paxPulse * 0.26).toFixed(2)})`
              : `rgba(34, 211, 238, ${(0.34 + (1 - paxPulse) * 0.26).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.4 + paxPulse * 0.5, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#fde047' : '#22d3ee';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = paxPulse > 0.5 ? '#06b6d4' : '#facc15';
          ctx.stroke();
        } else if (pax.kind === 'roswell_alien') {
          // Bright neon-green pulsing Roswell alien dot
          ctx.beginPath();
          ctx.arc(px, py, 5.2 + paxPulse * 2.6, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(74, 222, 128, ${(0.34 + paxPulse * 0.3).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.5 + paxPulse * 0.55, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#4ade80' : '#22c55e';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = '#052e16';
          ctx.stroke();
        } else if (pax.kind === 'hazmat_scientist') {
          // Bright yellow-amber pulsing Hazmat Scientist dot
          ctx.beginPath();
          ctx.arc(px, py, 5.2 + paxPulse * 2.5, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(251, 191, 36, ${(0.34 + paxPulse * 0.28).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.4 + paxPulse * 0.55, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#fde047' : '#f59e0b';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = '#1b1f2a';
          ctx.stroke();
        } else if (pax.kind === 'conspiracy_nutter') {
          // Bright violet pulsing Conspiracy Nutter dot
          ctx.beginPath();
          ctx.arc(px, py, 5.2 + paxPulse * 2.6, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(192, 132, 252, ${(0.36 + paxPulse * 0.3).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.5 + paxPulse * 0.55, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#c084fc' : '#a855f7';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = '#2e1065';
          ctx.stroke();
        } else {
          // Pulsing red/white dot for hospital patient
          ctx.beginPath();
          ctx.arc(px, py, 4.8 + paxPulse * 2.4, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(239, 68, 68, ${(0.28 + paxPulse * 0.28).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 3.3 + paxPulse * 0.5, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#ef4444' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = paxPulse > 0.5 ? '#ffffff' : '#ef4444';
          ctx.stroke();
        }
      }
    }

    // 5b. Active Black Hole swirling purple vortex dot (scales gently with blackHole.radius)
    if (minimap.blackHole) {
      const bhX = toMapX(minimap.blackHole.x);
      const bhY = toMapY(minimap.blackHole.z);
      const swirl = nowMs * 0.008;
      const worldRadius =
        minimap.blackHole.radius !== undefined && Number.isFinite(minimap.blackHole.radius)
          ? Math.max(0, minimap.blackHole.radius)
          : 0;
      const radiusBoost =
        worldRadius > 0 ? Math.min(18, Math.max(0, worldRadius * scale * 0.75)) : 0;
      const haloR = 9.5 + radiusBoost + pulse * 3.0;
      const swirlR = 6.2 + radiusBoost * 0.65;
      const coreR = 3.8 + radiusBoost * 0.38;

      ctx.save();
      ctx.translate(bhX, bhY);

      ctx.beginPath();
      ctx.arc(0, 0, haloR, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(168, 85, 247, ${(0.32 + pulse * 0.25).toFixed(2)})`;
      ctx.fill();

      // Rotating purple/magenta vortex arms
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 1.8;
      for (let i = 0; i < 3; i++) {
        const a = swirl + (i * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.arc(0, 0, swirlR, a, a + 1.15);
        ctx.stroke();
      }

      // Pitch-black event horizon core
      ctx.beginPath();
      ctx.arc(0, 0, coreR, 0, Math.PI * 2);
      ctx.fillStyle = '#090414';
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#d946ef';
      ctx.stroke();
      ctx.restore();
    }

    // 6. Active Police Cruisers (flashing red / blue)
    const sirenFlashBlue = Math.floor(nowMs / 160) % 2 === 0;
    for (const cop of minimap.police) {
      const px = toMapX(cop.x);
      const py = toMapY(cop.z);
      const coreColor = sirenFlashBlue ? '#3b82f6' : '#ef4444';
      const glowColor = sirenFlashBlue ? 'rgba(59, 130, 246, 0.45)' : 'rgba(239, 68, 68, 0.45)';

      ctx.beginPath();
      ctx.arc(px, py, 6.2, 0, Math.PI * 2);
      ctx.fillStyle = glowColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = coreColor;
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    // 6b. Parked Bin Truck marker (when player is on foot or driving a borrowed car)
    if (
      minimap.parkedTruckX !== undefined &&
      minimap.parkedTruckZ !== undefined &&
      Number.isFinite(minimap.parkedTruckX) &&
      Number.isFinite(minimap.parkedTruckZ)
    ) {
      const ptx = toMapX(minimap.parkedTruckX);
      const pty = toMapY(minimap.parkedTruckZ);

      ctx.save();
      ctx.translate(ptx, pty);

      ctx.beginPath();
      ctx.arc(0, 0, 8.2 + pulse * 2.0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(74, 222, 128, ${(0.28 + pulse * 0.2).toFixed(2)})`;
      ctx.fill();

      // Rounded rect marker with dark outline
      const w = 13;
      const h = 13;
      const r = 3.2;
      const x0 = -w / 2;
      const y0 = -h / 2;
      ctx.beginPath();
      ctx.moveTo(x0 + r, y0);
      ctx.lineTo(x0 + w - r, y0);
      ctx.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
      ctx.lineTo(x0 + w, y0 + h - r);
      ctx.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
      ctx.lineTo(x0 + r, y0 + h);
      ctx.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
      ctx.lineTo(x0, y0 + r);
      ctx.quadraticCurveTo(x0, y0, x0 + r, y0);
      ctx.closePath();
      ctx.fillStyle = '#4ade80';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#1b1f2a';
      ctx.stroke();

      ctx.font = '900 8.5px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#052e16';
      ctx.fillText('T', 0, 0.5);
      ctx.restore();
    }

    // 6c. Active Waypoint Target Ring + Crosshair + Subtle Directional Edge Pointer
    if (
      minimap.waypoint &&
      Number.isFinite(minimap.waypoint.x) &&
      Number.isFinite(minimap.waypoint.z)
    ) {
      const wpX = toMapX(minimap.waypoint.x);
      const wpY = toMapY(minimap.waypoint.z);
      const pX = toMapX(minimap.truckX);
      const pY = toMapY(minimap.truckZ);
      const dx = wpX - pX;
      const dy = wpY - pY;
      const mapDist = Math.hypot(dx, dy);

      // Subtle dashed cyan guide line when waypoint is far
      if (mapDist > 26) {
        ctx.save();
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
        ctx.lineWidth = 1.3;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(pX, pY);
        ctx.lineTo(wpX, wpY);
        ctx.stroke();
        ctx.restore();
      }

      // Clamp directional pointer to minimap edge if waypoint lies near/beyond edge or far away
      const edgePad = 9;
      const isOutOfBounds =
        wpX < edgePad || wpX > size - edgePad || wpY < edgePad || wpY > size - edgePad;

      if (isOutOfBounds || mapDist > 42) {
        const angle = Math.atan2(dy, dx);
        const clampedX = Math.max(edgePad, Math.min(size - edgePad, wpX));
        const clampedY = Math.max(edgePad, Math.min(size - edgePad, wpY));
        const ptrX = isOutOfBounds ? clampedX : pX + Math.cos(angle) * 20;
        const ptrY = isOutOfBounds ? clampedY : pY + Math.sin(angle) * 20;

        ctx.save();
        ctx.translate(ptrX, ptrY);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(5.5, 0);
        ctx.lineTo(-3.5, -3.8);
        ctx.lineTo(-1.5, 0);
        ctx.lineTo(-3.5, 3.8);
        ctx.closePath();
        ctx.fillStyle = '#22d3ee';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#fde047';
        ctx.stroke();
        ctx.restore();
      }

      // Pulsing cyan/gold crosshair + target ring at waypoint position
      if (!isOutOfBounds) {
        ctx.save();
        ctx.translate(wpX, wpY);

        ctx.beginPath();
        ctx.arc(0, 0, 8.2 + pulse * 3.0, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(34, 211, 238, ${(0.22 + pulse * 0.24).toFixed(2)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, 5.4 + pulse * 0.8, 0, Math.PI * 2);
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Crosshair ticks
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-8.5, 0);
        ctx.lineTo(-3.5, 0);
        ctx.moveTo(3.5, 0);
        ctx.lineTo(8.5, 0);
        ctx.moveTo(0, -8.5);
        ctx.lineTo(0, -3.5);
        ctx.moveTo(0, 3.5);
        ctx.lineTo(0, 8.5);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = '#fde047';
        ctx.fill();
        ctx.restore();
      }
    }

    // 7. Player Truck directional yellow arrow
    const tx = toMapX(minimap.truckX);
    const ty = toMapY(minimap.truckZ);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(-minimap.truckYaw);
    ctx.beginPath();
    ctx.moveTo(0, -7.5);
    ctx.lineTo(5.2, 5.5);
    ctx.lineTo(0, 2.8);
    ctx.lineTo(-5.2, 5.5);
    ctx.closePath();
    ctx.fillStyle = '#fde047';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#1b1f2a';
    ctx.stroke();
    ctx.restore();
  }

  private getFullMapTransform(minimap: MinimapState): {
    width: number;
    height: number;
    scale: number;
    centerX: number;
    centerY: number;
    toMapX: (wx: number) => number;
    toMapY: (wz: number) => number;
    toWorldX: (px: number) => number;
    toWorldZ: (py: number) => number;
  } {
    const width = 700;
    const height = 560;
    const padX = 28;
    const padY = 24;
    const onAlien = Boolean(minimap.onAlienPlanet && minimap.alienPlanetHalfExtent !== undefined);
    const originX = onAlien ? (minimap.alienPlanetCenterX ?? 0) : 0;
    const originZ = onAlien ? (minimap.alienPlanetCenterZ ?? -560) : 0;
    const span = Math.max(
      1,
      (onAlien ? (minimap.alienPlanetHalfExtent ?? 84) : minimap.worldHalfExtent) * 2
    );
    const scale = Math.min((width - padX * 2) / span, (height - padY * 2) / span);
    const centerX = width * 0.5;
    const centerY = height * 0.5;
    return {
      width,
      height,
      scale,
      centerX,
      centerY,
      toMapX: (wx: number) => centerX + (wx - originX) * scale,
      toMapY: (wz: number) => centerY + (wz - originZ) * scale,
      toWorldX: (px: number) => originX + (px - centerX) / scale,
      toWorldZ: (py: number) => originZ + (py - centerY) / scale,
    };
  }

  private drawFullMap(minimap: MinimapState, nowMs = performance.now()): void {
    const ctx = this.pauseMapCtx;
    if (!ctx) {
      return;
    }

    const onAlien = Boolean(minimap.onAlienPlanet && minimap.alienPlanetHalfExtent !== undefined);
    const { width, height, scale, toMapX, toMapY } = this.getFullMapTransform(minimap);
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.007);

    // 1. Lush suburban / desert / alien backdrop + subtle map grid
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = onAlien ? '#1d1238' : minimap.securityFenceZ !== undefined ? '#7b4d2c' : '#294c36';
    ctx.fillRect(0, 0, width, height);

    if (onAlien) {
      const ox = minimap.alienPlanetCenterX ?? 0;
      const oz = minimap.alienPlanetCenterZ ?? -560;
      ctx.save();
      ctx.strokeStyle = '#1b1730';
      ctx.lineWidth = Math.max(12, 13 * scale);
      ctx.lineJoin = 'round';
      ctx.strokeRect(toMapX(ox - 46), toMapY(oz - 44), 92 * scale, 88 * scale);
      ctx.beginPath();
      ctx.moveTo(toMapX(ox), toMapY(oz + 68));
      ctx.lineTo(toMapX(ox), toMapY(oz));
      ctx.stroke();

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.8)';
      ctx.lineWidth = 2.4;
      ctx.strokeRect(toMapX(ox - 46), toMapY(oz - 44), 92 * scale, 88 * scale);
      ctx.beginPath();
      ctx.moveTo(toMapX(ox), toMapY(oz + 68));
      ctx.lineTo(toMapX(ox), toMapY(oz));
      ctx.stroke();
      ctx.restore();
    }

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 40; x < width; x += 40) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = 40; y < height; y += 40) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // 1b. Bayside Ocean Coastline & Sandy Beach (x > oceanShoreX is ocean)
    if (
      minimap.oceanShoreX !== undefined &&
      Number.isFinite(minimap.oceanShoreX)
    ) {
      const shoreX = toMapX(minimap.oceanShoreX);
      const sandW = Math.max(12, 18 * scale);

      const sandGrad = ctx.createLinearGradient(shoreX - sandW, 0, shoreX, 0);
      sandGrad.addColorStop(0, '#c2b280');
      sandGrad.addColorStop(1, '#f5deb3');
      ctx.fillStyle = sandGrad;
      ctx.fillRect(shoreX - sandW, 0, sandW, height);

      const oceanGrad = ctx.createLinearGradient(shoreX, 0, width, 0);
      oceanGrad.addColorStop(0, '#38bdf8');
      oceanGrad.addColorStop(0.35, '#0284c7');
      oceanGrad.addColorStop(1, '#0c4a6e');
      ctx.fillStyle = oceanGrad;
      ctx.fillRect(shoreX, 0, Math.max(0, width - shoreX), height);

      // Animated surf shoreline foam
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let y = 0; y <= height; y += 10) {
        const wave = Math.sin(y * 0.09 + nowMs * 0.004) * 2.2;
        if (y === 0) ctx.moveTo(shoreX + wave, y);
        else ctx.lineTo(shoreX + wave, y);
      }
      ctx.stroke();

      ctx.font = '900 10px "Trebuchet MS", sans-serif';
      ctx.fillStyle = 'rgba(224, 242, 254, 0.85)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (width - shoreX > 36) {
        ctx.fillText('OCEAN', shoreX + (width - shoreX) * 0.5, height - 18);
      }
    }

    // 1c. Alpine Ski Resort Mountain Slope Band (x > alpineSlopeX)
    if (
      minimap.alpineSlopeX !== undefined &&
      Number.isFinite(minimap.alpineSlopeX)
    ) {
      const slopeX = toMapX(minimap.alpineSlopeX);
      const slopeW = Math.max(0, width - slopeX);

      // Subtle frosty village snow dusting on left
      ctx.fillStyle = 'rgba(224, 242, 254, 0.14)';
      ctx.fillRect(0, 0, Math.max(0, slopeX), height);

      const slopeGrad = ctx.createLinearGradient(slopeX, 0, width, 0);
      slopeGrad.addColorStop(0, '#bae6fd');
      slopeGrad.addColorStop(0.4, '#e0f2fe');
      slopeGrad.addColorStop(1, '#f8fafc');
      ctx.fillStyle = slopeGrad;
      ctx.fillRect(slopeX, 0, slopeW, height);

      // Subtle diagonal ski-run lines clipped to mountain slope
      ctx.save();
      ctx.beginPath();
      ctx.rect(slopeX, 0, slopeW, height);
      ctx.clip();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
      ctx.lineWidth = 1.4;
      for (let d = -height; d < height + slopeW; d += 22) {
        ctx.beginPath();
        ctx.moveTo(slopeX + d, 0);
        ctx.lineTo(slopeX + d - 58, height);
        ctx.stroke();
      }
      ctx.restore();

      // Crisp frosty snowline edge
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(slopeX, 0);
      ctx.lineTo(slopeX, height);
      ctx.stroke();

      ctx.font = '900 10px "Trebuchet MS", sans-serif';
      ctx.fillStyle = 'rgba(12, 74, 110, 0.72)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (slopeW > 54) {
        ctx.fillText('SKI SLOPES', slopeX + slopeW * 0.5, height - 18);
      }
    }

    // 2. Full Road Network
    ctx.lineCap = 'round';
    for (const seg of minimap.roadSegments) {
      if (onAlien) break;
      const x1 = toMapX(seg.x1);
      const y1 = toMapY(seg.z1);
      const x2 = toMapX(seg.x2);
      const y2 = toMapY(seg.z2);
      const roadW = Math.max(5.5, seg.width * scale);

      // Kerb border
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = roadW + 2.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Asphalt surface
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = roadW;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Faint center lane marking
      ctx.save();
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    }

    // 2b. Area 51 Metallic Drive-Through Hangar Footprints (subtle rounded boxes over roads)
    if (minimap.hangars && minimap.hangars.length > 0) {
      ctx.save();
      for (const h of minimap.hangars) {
        const hx = toMapX(h.x);
        const hy = toMapY(h.z);
        const hw = Math.max(18, h.w * scale);
        const hd = Math.max(18, h.d * scale);
        const rx = hx - hw * 0.5;
        const ry = hy - hd * 0.5;
        const r = Math.min(6, hw * 0.22, hd * 0.22);

        ctx.beginPath();
        ctx.roundRect(rx, ry, hw, hd, r);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.34)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.85)';
        ctx.stroke();

        // Subtle metallic roof ribs
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        if (hw >= hd) {
          ctx.moveTo(rx + 4, hy);
          ctx.lineTo(rx + hw - 4, hy);
        } else {
          ctx.moveTo(hx, ry + 4);
          ctx.lineTo(hx, ry + hd - 4);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        if (hw >= 32 && hd >= 18) {
          ctx.font = '900 8px "Trebuchet MS", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(241, 245, 249, 0.82)';
          ctx.fillText('HANGAR', hx, hy);
        }
      }
      ctx.restore();
    }

    // 2c. Area 51 Fortified Security Perimeter Fence Line (bold dashed yellow-and-black border)
    if (
      minimap.securityFenceZ !== undefined &&
      Number.isFinite(minimap.securityFenceZ)
    ) {
      const fy = toMapY(minimap.securityFenceZ);
      ctx.save();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 6.0;
      ctx.beginPath();
      ctx.moveTo(0, fy);
      ctx.lineTo(width, fy);
      ctx.stroke();

      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3.2;
      ctx.setLineDash([12, 9]);
      ctx.beginPath();
      ctx.moveTo(0, fy);
      ctx.lineTo(width, fy);
      ctx.stroke();
      ctx.setLineDash([]);

      const fenceTag = '⚠ CLASSIFIED PERIMETER';
      ctx.font = '900 9px "Trebuchet MS", sans-serif';
      const ftw = ctx.measureText(fenceTag).width;
      const fbw = ftw + 10;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(10, fy - 7, fbw, 14);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(10, fy - 7, fbw, 14);
      ctx.fillStyle = '#facc15';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(fenceTag, 15, fy + 0.5);
      ctx.restore();
    }

    // 3. Bins: Collected (dimmed) vs Uncollected (bright glowing lime with crisp white border)
    for (const bin of minimap.bins) {
      const binIsAlien = bin.z < -400;
      if (onAlien !== binIsAlien) continue;
      const bx = toMapX(bin.x);
      const by = toMapY(bin.z);
      if (bin.emptied) {
        ctx.beginPath();
        ctx.arc(bx, by, 2.7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
        ctx.fill();
      } else {
        // Outer lime glow
        ctx.beginPath();
        ctx.arc(bx, by, 6.2 + pulse * 1.4, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(163, 230, 53, ${(0.28 + pulse * 0.22).toFixed(2)})`;
        ctx.fill();

        // Crisp bright lime dot with white border
        ctx.beginPath();
        ctx.arc(bx, by, 4.0, 0, Math.PI * 2);
        ctx.fillStyle = '#a3e635';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }

    // Helper for labeled circular landmark pins
    const drawPin = (
      wx: number | undefined,
      wz: number | undefined,
      symbol: string,
      label: string,
      bgColor: string,
      borderColor: string,
      textColor = '#ffffff',
      haloColor = 'rgba(255,255,255,0.2)',
    ): void => {
      if (wx === undefined || wz === undefined || !Number.isFinite(wx) || !Number.isFinite(wz)) {
        return;
      }
      const px = toMapX(wx);
      const py = toMapY(wz);
      ctx.save();
      ctx.translate(px, py);

      ctx.beginPath();
      ctx.arc(0, 0, 12.5 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = haloColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fillStyle = bgColor;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = borderColor;
      ctx.stroke();

      ctx.font = '900 10.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = textColor;
      ctx.fillText(symbol, 0, 0.5);

      // Crisp label tag underneath pin
      ctx.font = '900 8.5px "Trebuchet MS", sans-serif';
      const tw = ctx.measureText(label).width;
      const bw = tw + 8;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(-bw * 0.5, 11.5, bw, 11);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-bw * 0.5, 11.5, bw, 11);

      ctx.fillStyle = '#f8fafc';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, 17);
      ctx.restore();
    };

    // 4. Labeled Landmark Pins
    // Depot ('D' blue), Tip ('♻' green), Police ('P' navy), Servo ('⛽' orange),
    // School ('S') / Hospital ('H') OR Lifeguard ('L') & Taxi Zones
    drawPin(
      minimap.depotX,
      minimap.depotZ,
      'D',
      'DEPOT',
      '#2563eb',
      '#ffffff',
      '#ffffff',
      'rgba(59, 130, 246, 0.34)',
    );
    drawPin(
      minimap.tipX,
      minimap.tipZ,
      '♻',
      'TIP',
      '#16a34a',
      '#dcfce7',
      '#ffffff',
      'rgba(74, 222, 128, 0.34)',
    );
    drawPin(
      minimap.policeStationX,
      minimap.policeStationZ,
      'P',
      'POLICE',
      '#1e3a8a',
      '#93c5fd',
      '#ffffff',
      'rgba(59, 130, 246, 0.3)',
    );
    drawPin(
      minimap.servoX,
      minimap.servoZ,
      '⛽',
      'SERVO',
      '#ea580c',
      '#fed7aa',
      '#ffffff',
      'rgba(251, 146, 60, 0.32)',
    );
    drawPin(
      minimap.schoolX,
      minimap.schoolZ,
      'S',
      'SCHOOL',
      '#eab308',
      '#1b1f2a',
      '#1b1f2a',
      'rgba(250, 204, 21, 0.3)',
    );
    drawPin(
      minimap.hospitalX,
      minimap.hospitalZ,
      'H',
      'HOSP',
      '#ffffff',
      '#ef4444',
      '#dc2626',
      'rgba(239, 68, 68, 0.3)',
    );
    drawPin(
      minimap.lifeguardX,
      minimap.lifeguardZ,
      'L',
      'LIFEGUARD',
      '#f97316',
      '#ffffff',
      '#ffffff',
      'rgba(249, 115, 22, 0.34)',
    );

    if (minimap.taxiZones && minimap.taxiZones.length > 0) {
      for (const tz of minimap.taxiZones) {
        drawPin(
          tz.x,
          tz.z,
          tz.badge,
          tz.highlighted ? 'TAXI ★' : 'TAXI',
          tz.highlighted ? '#facc15' : '#0f172a',
          tz.highlighted ? '#1b1f2a' : '#f59e0b',
          tz.highlighted ? '#1b1f2a' : '#fde047',
          tz.highlighted ? 'rgba(250, 204, 21, 0.45)' : 'rgba(245, 158, 11, 0.22)',
        );
      }
    }

    // 4b. Alpine Ski Lift Cable Line + Landmark Pins
    if (
      minimap.skiLiftBaseX !== undefined &&
      minimap.skiLiftBaseZ !== undefined &&
      minimap.summitLodgeX !== undefined &&
      Number.isFinite(minimap.skiLiftBaseX) &&
      Number.isFinite(minimap.skiLiftBaseZ) &&
      Number.isFinite(minimap.summitLodgeX)
    ) {
      const lx1 = toMapX(minimap.skiLiftBaseX);
      const ly1 = toMapY(minimap.skiLiftBaseZ);
      const lx2 = toMapX(minimap.summitLodgeX);
      const ly2 = toMapY(
        minimap.summitLodgeZ !== undefined && Number.isFinite(minimap.summitLodgeZ)
          ? minimap.summitLodgeZ
          : minimap.skiLiftBaseZ,
      );
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 4;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(lx1, ly1);
      ctx.lineTo(lx2, ly2);
      ctx.stroke();

      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(lx1, ly1);
      ctx.lineTo(lx2, ly2);
      ctx.stroke();
      ctx.restore();
    }

    drawPin(
      minimap.skiPatrolX,
      minimap.skiPatrolZ,
      '⛑',
      'SKI PATROL',
      '#dc2626',
      '#ffffff',
      '#ffffff',
      'rgba(239, 68, 68, 0.36)',
    );
    drawPin(
      minimap.summitLodgeX,
      minimap.summitLodgeZ,
      '🏔',
      'SUMMIT',
      '#0ea5e9',
      '#fde047',
      '#ffffff',
      'rgba(56, 189, 248, 0.4)',
    );
    drawPin(
      minimap.chaletShuttleX,
      minimap.chaletShuttleZ,
      '☕',
      'CHALET',
      '#d97706',
      '#fef3c7',
      '#ffffff',
      'rgba(245, 158, 11, 0.36)',
    );
    drawPin(
      minimap.skiLiftBaseX,
      minimap.skiLiftBaseZ,
      '🚡',
      'SKI LIFT',
      '#facc15',
      '#dc2626',
      '#1b1f2a',
      'rgba(250, 204, 21, 0.4)',
    );

    // 4c. Area 51 Secret Base Landmark Pins (UFO Launch Pad + Bio-Lab Containment Bunker)
    drawPin(
      minimap.launchPadX,
      minimap.launchPadZ,
      '🛸',
      'LAUNCH PAD',
      '#0891b2',
      '#4ade80',
      '#ffffff',
      'rgba(34, 211, 238, 0.44)',
    );
    drawPin(
      minimap.containmentX,
      minimap.containmentZ,
      '☢️',
      'CONTAINMENT',
      '#d97706',
      '#fde047',
      '#1b1f2a',
      'rgba(245, 158, 11, 0.42)',
    );

    if (onAlien) {
      drawPin(
        minimap.stargateBX,
        minimap.stargateBZ,
        '🌀',
        'STARGATE → EARTH',
        '#1e1b4b',
        '#22d3ee',
        '#ffffff',
        'rgba(34, 211, 238, 0.48)',
      );
    } else {
      drawPin(
        minimap.stargateAX,
        minimap.stargateAZ,
        '🌀',
        'STARGATE → XENON-9',
        '#1e1b4b',
        '#22d3ee',
        '#ffffff',
        'rgba(34, 211, 238, 0.46)',
      );
      drawPin(
        minimap.energyLabX,
        minimap.energyLabZ,
        '⚡',
        'ENERGY LAB',
        '#7c2d12',
        '#fb923c',
        '#ffffff',
        'rgba(251, 146, 60, 0.44)',
      );
      drawPin(
        minimap.smuggleDropX,
        minimap.smuggleDropZ,
        '🕵️',
        'SECRET DROP',
        '#581c87',
        '#d8b4fe',
        '#ffffff',
        'rgba(168, 85, 247, 0.44)',
      );
      drawPin(
        minimap.securityDropX,
        minimap.securityDropZ,
        '🕶️',
        'MP TURN-IN',
        '#0f172a',
        '#38bdf8',
        '#ffffff',
        'rgba(56, 189, 248, 0.4)',
      );
    }
    drawPin(
      minimap.blackHoleGenX,
      minimap.blackHoleGenZ,
      '🕳️',
      'BH GEN',
      '#2e1065',
      '#e879f9',
      '#ffffff',
      'rgba(217, 70, 239, 0.45)',
    );
    drawPin(
      minimap.ufoX,
      minimap.ufoZ,
      '🛸',
      'FLYABLE UFO',
      '#064e3b',
      '#a3e635',
      '#ffffff',
      'rgba(74, 222, 128, 0.46)',
    );

    // 5. Active Side Job Markers (👧 / 🏥 / 🛟 / 🚕 / ⛷️ / ☕)
    if (minimap.passengers && minimap.passengers.length > 0) {
      const paxPulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
      for (const pax of minimap.passengers) {
        const px = toMapX(pax.x);
        const py = toMapY(pax.z);

        if (pax.kind === 'stranded_skier') {
          ctx.save();
          ctx.translate(px, py);
          ctx.beginPath();
          ctx.arc(0, 0, 10.5 + paxPulse * 3.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(239, 68, 68, ${(0.3 + paxPulse * 0.32).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, 7.2 + paxPulse * 0.8, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#ef4444' : '#ffffff';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = paxPulse > 0.5 ? '#ffffff' : '#dc2626';
          ctx.stroke();

          ctx.font = '900 9.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('⛷', 0, 0.5);
          ctx.restore();
          continue;
        }

        if (pax.kind === 'vip_skier') {
          ctx.save();
          ctx.translate(px, py);
          ctx.beginPath();
          ctx.arc(0, 0, 10.5 + paxPulse * 3.2, 0, Math.PI * 2);
          ctx.fillStyle =
            paxPulse > 0.5
              ? `rgba(250, 204, 21, ${(0.34 + paxPulse * 0.28).toFixed(2)})`
              : `rgba(34, 211, 238, ${(0.34 + (1 - paxPulse) * 0.28).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, 7.2 + paxPulse * 0.8, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#fde047' : '#22d3ee';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = paxPulse > 0.5 ? '#06b6d4' : '#facc15';
          ctx.stroke();

          ctx.font = '900 9.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('☕', 0, 0.5);
          ctx.restore();
          continue;
        }

        if (pax.kind === 'roswell_alien') {
          ctx.save();
          ctx.translate(px, py);
          ctx.beginPath();
          ctx.arc(0, 0, 10.8 + paxPulse * 3.4, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(74, 222, 128, ${(0.34 + paxPulse * 0.32).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, 7.4 + paxPulse * 0.85, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#4ade80' : '#22c55e';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = '#052e16';
          ctx.stroke();

          ctx.font = '900 9.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('👽', 0, 0.5);
          ctx.restore();
          continue;
        }

        if (pax.kind === 'hazmat_scientist') {
          ctx.save();
          ctx.translate(px, py);
          ctx.beginPath();
          ctx.arc(0, 0, 10.6 + paxPulse * 3.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(251, 191, 36, ${(0.34 + paxPulse * 0.3).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, 7.4 + paxPulse * 0.8, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#fde047' : '#f59e0b';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = '#1b1f2a';
          ctx.stroke();

          ctx.font = '900 9.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('☢️', 0, 0.5);
          ctx.restore();
          continue;
        }

        if (pax.kind === 'conspiracy_nutter') {
          ctx.save();
          ctx.translate(px, py);
          ctx.beginPath();
          ctx.arc(0, 0, 10.8 + paxPulse * 3.4, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(192, 132, 252, ${(0.36 + paxPulse * 0.32).toFixed(2)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(0, 0, 7.6 + paxPulse * 0.85, 0, Math.PI * 2);
          ctx.fillStyle = paxPulse > 0.5 ? '#c084fc' : '#a855f7';
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = '#2e1065';
          ctx.stroke();

          ctx.font = '900 9.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('🕵️', 0, 0.5);
          ctx.restore();
          continue;
        }

        const emoji =
          pax.kind === 'school_child'
            ? '👧'
            : pax.kind === 'patient'
              ? '🏥'
              : pax.kind === 'swimmer'
                ? '🛟'
                : '🚕';
        const ringColor =
          pax.kind === 'patient'
            ? '#ef4444'
            : pax.kind === 'swimmer'
              ? '#fb923c'
              : '#fde047';

        ctx.save();
        ctx.translate(px, py);
        ctx.beginPath();
        ctx.arc(0, 0, 10 + pulse * 2.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = ringColor;
        ctx.stroke();

        ctx.font = '900 10.5px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(emoji, 0, 0.5);
        ctx.restore();
      }
    }

    // 6. Black Hole Vortex
    if (minimap.blackHole) {
      const bhX = toMapX(minimap.blackHole.x);
      const bhY = toMapY(minimap.blackHole.z);
      const swirl = nowMs * 0.008;
      const worldRadius =
        minimap.blackHole.radius !== undefined && Number.isFinite(minimap.blackHole.radius)
          ? Math.max(0, minimap.blackHole.radius)
          : 0;
      const radiusBoost =
        worldRadius > 0 ? Math.min(28, Math.max(0, worldRadius * scale * 0.75)) : 0;

      ctx.save();
      ctx.translate(bhX, bhY);
      ctx.beginPath();
      ctx.arc(0, 0, 14 + radiusBoost + pulse * 3.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(168, 85, 247, ${(0.32 + pulse * 0.24).toFixed(2)})`;
      ctx.fill();

      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2.2;
      for (let i = 0; i < 3; i++) {
        const a = swirl + (i * Math.PI * 2) / 3;
        ctx.beginPath();
        ctx.arc(0, 0, 9.5 + radiusBoost * 0.65, a, a + 1.2);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(0, 0, 5.5 + radiusBoost * 0.38, 0, Math.PI * 2);
      ctx.fillStyle = '#090414';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#d946ef';
      ctx.stroke();
      ctx.restore();
    }

    // 7. Police Cars (flashing red / blue dots)
    const sirenFlashBlue = Math.floor(nowMs / 170) % 2 === 0;
    for (const cop of minimap.police) {
      const cx = toMapX(cop.x);
      const cy = toMapY(cop.z);
      const coreColor = sirenFlashBlue ? '#3b82f6' : '#ef4444';
      const glowColor = sirenFlashBlue ? 'rgba(59, 130, 246, 0.5)' : 'rgba(239, 68, 68, 0.5)';

      ctx.beginPath();
      ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = glowColor;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fillStyle = coreColor;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    // 8. Parked Truck ('T')
    if (
      minimap.parkedTruckX !== undefined &&
      minimap.parkedTruckZ !== undefined &&
      Number.isFinite(minimap.parkedTruckX) &&
      Number.isFinite(minimap.parkedTruckZ)
    ) {
      const ptx = toMapX(minimap.parkedTruckX);
      const pty = toMapY(minimap.parkedTruckZ);
      ctx.save();
      ctx.translate(ptx, pty);
      ctx.beginPath();
      ctx.arc(0, 0, 11 + pulse * 2.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(74, 222, 128, ${(0.28 + pulse * 0.2).toFixed(2)})`;
      ctx.fill();

      ctx.fillStyle = '#4ade80';
      ctx.strokeStyle = '#1b1f2a';
      ctx.lineWidth = 2;
      ctx.fillRect(-8, -8, 16, 16);
      ctx.strokeRect(-8, -8, 16, 16);

      ctx.font = '900 10.5px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#052e16';
      ctx.fillText('T', 0, 0.5);
      ctx.restore();
    }

    // 8b. Active Waypoint Pulsing Cyan/Gold Target Ring + Crosshair + 📍 Pin
    if (
      minimap.waypoint &&
      Number.isFinite(minimap.waypoint.x) &&
      Number.isFinite(minimap.waypoint.z)
    ) {
      const wpX = toMapX(minimap.waypoint.x);
      const wpY = toMapY(minimap.waypoint.z);
      const pX = toMapX(minimap.truckX);
      const pY = toMapY(minimap.truckZ);

      // Dashed cyan route guideline from player to waypoint
      ctx.save();
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.52)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.moveTo(pX, pY);
      ctx.lineTo(wpX, wpY);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(wpX, wpY);

      // Outer pulsing cyan glow ring
      ctx.beginPath();
      ctx.arc(0, 0, 18 + pulse * 6.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(34, 211, 238, ${(0.22 + pulse * 0.22).toFixed(2)})`;
      ctx.fill();

      // Golden target ring
      ctx.beginPath();
      ctx.arc(0, 0, 12.5 + pulse * 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Crisp cyan crosshair ticks
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-20, 0);
      ctx.lineTo(-9, 0);
      ctx.moveTo(9, 0);
      ctx.lineTo(20, 0);
      ctx.moveTo(0, -20);
      ctx.lineTo(0, -9);
      ctx.moveTo(0, 9);
      ctx.lineTo(0, 20);
      ctx.stroke();

      // Pin badge
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#22d3ee';
      ctx.stroke();

      ctx.font = '900 12px "Segoe UI Emoji", "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('📍', 0, 0.5);

      // Label pill below pin
      ctx.font = '900 9.5px "Trebuchet MS", sans-serif';
      const wpLabel = 'WAYPOINT';
      const tw = ctx.measureText(wpLabel).width;
      const bw = tw + 10;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillRect(-bw * 0.5, 14, bw, 13);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(-bw * 0.5, 14, bw, 13);
      ctx.fillStyle = '#fde047';
      ctx.fillText(wpLabel, 0, 20.5);
      ctx.restore();
    }

    // 9. Player Directional Arrow
    const tx = toMapX(minimap.truckX);
    const ty = toMapY(minimap.truckZ);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(-minimap.truckYaw);
    ctx.beginPath();
    ctx.moveTo(0, -10.5);
    ctx.lineTo(7.5, 7.5);
    ctx.lineTo(0, 3.8);
    ctx.lineTo(-7.5, 7.5);
    ctx.closePath();
    ctx.fillStyle = '#fde047';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#1b1f2a';
    ctx.stroke();
    ctx.restore();
  }

  private updateComboMeter(comboCount: number, comboTimerRatio: number): void {
    if (comboCount < 2) {
      if (this.lastComboCount >= 2) {
        this.comboCardEl.classList.remove('visible', 'bump', 'tier-hot', 'tier-menace');
      }
      this.lastComboCount = comboCount;
      this.lastComboTimerPct = -1;
      return;
    }

    const comboPct = Math.max(0, Math.min(100, Math.round(comboTimerRatio * 100)));
    if (comboPct !== this.lastComboTimerPct) {
      this.lastComboTimerPct = comboPct;
      this.comboFillEl.style.width = `${comboPct}%`;
    }

    if (comboCount !== this.lastComboCount) {
      const wasActive = this.lastComboCount >= 2;
      const incremented = comboCount > this.lastComboCount;
      this.lastComboCount = comboCount;

      this.comboTitleEl.textContent = `CHAOS COMBO ×${comboCount}`;

      const spice = getComboSpiceLabel(comboCount);
      this.comboSpiceEl.textContent = spice;
      this.comboSpiceEl.classList.toggle('visible', spice !== '');

      this.comboCardEl.classList.add('visible');
      this.comboCardEl.classList.toggle('tier-hot', comboCount >= 3 && comboCount < 8);
      this.comboCardEl.classList.toggle('tier-menace', comboCount >= 8);

      if (wasActive && incremented) {
        this.comboCardEl.classList.remove('bump');
        // Force reflow so rapid combo increments re-trigger the scale bump cleanly
        void this.comboCardEl.offsetWidth;
        this.comboCardEl.classList.add('bump');
      }
    }
  }

  private updateHopperManifest(manifest?: HopperManifest): void {
    const kids = manifest ? Math.max(0, Math.floor(manifest.kids)) : 0;
    const patients = manifest ? Math.max(0, Math.floor(manifest.patients)) : 0;
    const swimmers = manifest ? Math.max(0, Math.floor(manifest.swimmers)) : 0;
    const taxiPassengers = manifest ? Math.max(0, Math.floor(manifest.taxiPassengers)) : 0;
    const taxiDestinations = manifest?.taxiDestinations ?? [];
    const strandedSkiers = manifest ? Math.max(0, Math.floor(manifest.strandedSkiers ?? 0)) : 0;
    const vipSkiers = manifest ? Math.max(0, Math.floor(manifest.vipSkiers ?? 0)) : 0;
    const vipDestinations = manifest?.vipDestinations ?? [];
    const roswellAliens = manifest ? Math.max(0, Math.floor(manifest.roswellAliens ?? 0)) : 0;
    const hazmatScientists = manifest ? Math.max(0, Math.floor(manifest.hazmatScientists ?? 0)) : 0;
    const conspiracyNutters = manifest ? Math.max(0, Math.floor(manifest.conspiracyNutters ?? 0)) : 0;
    const locals = manifest ? Math.max(0, Math.floor(manifest.locals)) : 0;
    const cops = manifest ? Math.max(0, Math.floor(manifest.cops)) : 0;
    const injured = manifest ? Math.max(0, Math.floor(manifest.injuredCount)) : 0;
    const squished = manifest ? Math.max(0, Math.floor(manifest.incapacitatedCount)) : 0;

    const totalRiders =
      kids +
      patients +
      swimmers +
      taxiPassengers +
      strandedSkiers +
      vipSkiers +
      roswellAliens +
      hazmatScientists +
      conspiracyNutters +
      locals +
      cops;
    const sig =
      totalRiders > 0
        ? `${kids}|${patients}|${swimmers}|${taxiPassengers}:${taxiDestinations.join(',')}|${strandedSkiers}|${vipSkiers}:${vipDestinations.join(',')}|${roswellAliens}|${hazmatScientists}|${conspiracyNutters}|${locals}|${cops}|${injured}|${squished}`
        : '';

    if (sig === this.lastManifestSig) {
      return;
    }
    this.lastManifestSig = sig;

    if (totalRiders <= 0) {
      this.manifestPillEl.classList.remove('visible');
      this.manifestPillEl.replaceChildren();
      return;
    }

    this.manifestPillEl.replaceChildren();

    const addItem = (kindClass: string, text: string): void => {
      const span = document.createElement('span');
      span.className = `bts-manifest-item ${kindClass}`;
      span.textContent = text;
      this.manifestPillEl.appendChild(span);
    };

    if (kids > 0) {
      addItem('kind-kids', `🧒 ${kids} ${kids === 1 ? 'Kid' : 'Kids'}`);
    }
    if (patients > 0) {
      addItem('kind-patients', `🏥 ${patients} ${patients === 1 ? 'Patient' : 'Patients'}`);
    }
    if (swimmers > 0) {
      addItem('kind-swimmers', `🛟 ${swimmers} ${swimmers === 1 ? 'Swimmer' : 'Swimmers'}`);
    }
    if (taxiPassengers > 0) {
      const destText =
        taxiDestinations.length > 0 ? ` (→ ${taxiDestinations.join(', ')})` : '';
      addItem('kind-taxi', `🚕 ${taxiPassengers} Taxi${destText}`);
    }
    if (strandedSkiers > 0) {
      addItem('kind-stranded-skiers', `⛷️ ${strandedSkiers} Stranded`);
    }
    if (vipSkiers > 0) {
      const vipDestText =
        vipDestinations.length > 0 ? ` → ${vipDestinations.join('/')}` : '';
      addItem('kind-vip-skiers', `☕ ${vipSkiers} VIP${vipDestText}`);
    }
    if (roswellAliens > 0) {
      addItem('kind-roswell-aliens', `👽 ${roswellAliens}`);
    }
    if (hazmatScientists > 0) {
      addItem('kind-hazmat-scientists', `☢️ ${hazmatScientists}`);
    }
    if (conspiracyNutters > 0) {
      addItem('kind-conspiracy-nutters', `🕵️ ${conspiracyNutters}`);
    }
    if (locals > 0) {
      addItem('kind-locals', `😠 ${locals} ${locals === 1 ? 'Local' : 'Locals'}`);
    }
    if (cops > 0) {
      addItem('kind-cops', `👮 ${cops} ${cops === 1 ? 'Cop' : 'Cops'}`);
    }

    if (injured > 0) {
      const badge = document.createElement('span');
      badge.className = 'bts-manifest-warn warn-injured';
      badge.textContent = `🩹 ${injured} Injured`;
      this.manifestPillEl.appendChild(badge);
    }
    if (squished > 0) {
      const badge = document.createElement('span');
      badge.className = 'bts-manifest-warn warn-squished';
      badge.textContent = `💀 ${squished} Squished`;
      this.manifestPillEl.appendChild(badge);
    }

    this.manifestPillEl.classList.add('visible');
  }

  private updateContextPrompt(state: GameHudState): void {
    let text = '';
    let modeClass = '';
    const grabKey = state.gamepadConnected ? 'A' : 'SPACE / E';
    const servoKey = state.gamepadConnected ? 'A' : 'E / SPACE';
    const yeetKey = state.gamepadConnected ? 'X' : 'Q';
    const hornKey = state.gamepadConnected ? 'RB' : 'H';
    const kidsInHopper = state.hopperManifest?.kids ?? 0;
    const patientsInHopper = state.hopperManifest?.patients ?? 0;
    const swimmersInHopper = state.hopperManifest?.swimmers ?? 0;
    const taxiInHopper = state.hopperManifest?.taxiPassengers ?? 0;
    const strandedInHopper = state.hopperManifest?.strandedSkiers ?? 0;
    const vipInHopper = state.hopperManifest?.vipSkiers ?? 0;
    const aliensInHopper = state.hopperManifest?.roswellAliens ?? 0;
    const scientistsInHopper = state.hopperManifest?.hazmatScientists ?? 0;
    const nuttersInHopper = state.hopperManifest?.conspiracyNutters ?? 0;

    const isDrivingBorrowedCar = Boolean(state.drivingVehicleLabel);
    const leftHeld = state.leftHeldLabel ?? null;
    const leftTargeted = state.leftTargetedLabel ?? null;
    const hasDualArms = state.armTier >= 4 || Boolean(leftHeld) || Boolean(leftTargeted);

    if (state.jailPrompt) {
      text = state.jailPrompt;
      modeClass = 'mode-jail';
    } else if (state.isInsideBuilding) {
      if (state.interiorPrompt) {
        text = state.interiorPrompt;
        modeClass = 'mode-interior';
      }
    } else if (state.isOnFoot && state.doorwayPrompt) {
      text = state.doorwayPrompt;
      modeClass = 'mode-doorway';
    } else if (state.area51Prompt) {
      text = state.area51Prompt;
      modeClass = 'mode-area51';
    } else if (!state.isFlyingUfo && state.canBoardUfo) {
      text = '🛸 [G] BOARD FLYABLE UFO!';
      modeClass = 'mode-board-ufo';
    } else if (state.isFlyingUfo) {
      text = '';
      modeClass = '';
    } else if (state.inServoZone) {
      text = `🥧☕ PRESS [${servoKey}] — Pie & Iced Coffee ($15, +60 HP)`;
      modeClass = 'mode-servo';
    } else if (state.isOnFoot && state.canEnterTruck) {
      const enterKey = state.gamepadConnected ? 'D-UP' : 'G';
      text = `🚚 PRESS [${enterKey}] TO GET BACK IN TRUCK`;
      modeClass = 'mode-enter-truck';
    } else if (state.isOnFoot && state.canHijackVehicleLabel) {
      text = `🚗 [G] / [Y] Drive ${state.canHijackVehicleLabel}`;
      modeClass = 'mode-hijack';
    } else if (isDrivingBorrowedCar) {
      // Driving a hijacked neighbourhood car: hide bin-arm and bin-truck prompts cleanly
      text = '';
      modeClass = '';
    } else if (state.inDepotZone) {
      text = '🔧 [E] / [Space] Open Council Depot (Upgrades, Repairs & End Shift)';
      modeClass = 'mode-depot';
    } else if (!state.isOnFoot && state.inTipZone) {
      text = state.gamepadConnected
        ? '♻️ TIP ZONE — Stop & press [LB+X] to dump rubbish!'
        : '♻️ TIP ZONE — Stop & press [Shift+Q] to dump rubbish!';
      modeClass = 'mode-tip';
    } else if (!state.isOnFoot && state.inSchoolZone && kidsInHopper > 0) {
      text = `STOP & HONK [${hornKey}] TO DROP OFF KIDS AT SCHOOL!`;
      modeClass = 'mode-school';
    } else if (!state.isOnFoot && state.inHospitalZone && patientsInHopper > 0) {
      text = `STOP & HONK [${hornKey}] TO UNLOAD PATIENTS AT HOSPITAL!`;
      modeClass = 'mode-hospital';
    } else if (!state.isOnFoot && state.inLifeguardZone && swimmersInHopper > 0) {
      text = '🛟 STOP & HONK [H]/[RB] TO DROP OFF SWIMMERS ON BEACH!';
      modeClass = 'mode-lifeguard';
    } else if (
      !state.isOnFoot &&
      state.inTaxiZoneLabel &&
      (taxiInHopper > 0 || !state.hopperManifest)
    ) {
      text = `🚕 STOP & HONK [H]/[RB] TO DROP OFF TAXI PASSENGER AT ${state.inTaxiZoneLabel}!`;
      modeClass = 'mode-taxi';
    } else if (
      !state.isOnFoot &&
      state.inSkiPatrolZone &&
      (strandedInHopper > 0 || !state.hopperManifest)
    ) {
      text = '⛑️ SKI PATROL FIRST AID — Stop & Honk [H] to drop off Stranded Skiers!';
      modeClass = 'mode-ski-patrol';
    } else if (
      !state.isOnFoot &&
      state.inSummitLodgeZone &&
      (vipInHopper > 0 || !state.hopperManifest)
    ) {
      text = '🏔️ SUMMIT APRÈS-SKI LODGE — Stop & Honk [H] for VIP Shuttle Drop-Off!';
      modeClass = 'mode-summit-lodge';
    } else if (
      !state.isOnFoot &&
      state.inChaletShuttleZone &&
      (vipInHopper > 0 || !state.hopperManifest)
    ) {
      text = '☕ VILLAGE HOT CHOC CHALET — Stop & Honk [H] for VIP Shuttle Drop-Off!';
      modeClass = 'mode-chalet-shuttle';
    } else if (
      !state.isOnFoot &&
      state.inLaunchPadZone &&
      (aliensInHopper > 0 || !state.hopperManifest)
    ) {
      text = '🛸 [H] HONK TO BEAM UP ALIENS!';
      modeClass = 'mode-launch-pad';
    } else if (
      !state.isOnFoot &&
      state.inContainmentZone &&
      (scientistsInHopper > 0 || !state.hopperManifest)
    ) {
      text = '☢️ [H] HONK TO DELIVER HAZMAT SCIENTISTS!';
      modeClass = 'mode-containment';
    } else if (
      !state.isOnFoot &&
      state.inSmuggleDropZone &&
      (nuttersInHopper > 0 || !state.hopperManifest)
    ) {
      text = '🕵️ [H] HONK FOR SECRET DROP (+$220)!';
      modeClass = 'mode-smuggle-drop';
    } else if (
      !state.isOnFoot &&
      state.inSecurityDropZone &&
      (nuttersInHopper > 0 || !state.hopperManifest)
    ) {
      text = '🕶️ [H] HONK TO TURN IN NUTTER (+$120, -25 Menace)!';
      modeClass = 'mode-security-drop';
    } else if (!state.isOnFoot && (state.heldLabel || leftHeld)) {
      if (state.heldLabel && leftHeld) {
        text = `🦾 L: ${state.heldLabel} | R: ${leftHeld} — [${yeetKey}] YEET!`;
      } else if (state.heldLabel && leftTargeted) {
        text = `🦾 L: ${state.heldLabel} ([${yeetKey}] Yeet) | R: ${leftTargeted} ([${grabKey}] Grab)`;
      } else if (leftHeld && state.targetedLabel) {
        text = `🦾 L: ${state.targetedLabel} ([${grabKey}] Grab) | R: ${leftHeld} ([${yeetKey}] Yeet)`;
      } else if (leftHeld) {
        text = `🦾 R: ${leftHeld} — [${yeetKey}] YEET!`;
      } else if (hasDualArms) {
        text = `🦾 L: ${state.heldLabel} — [${yeetKey}] YEET!`;
      } else {
        text = `[${yeetKey}] YEET ${state.heldLabel}!`;
      }
      modeClass = 'mode-yeet';
    } else if (!state.isOnFoot && (state.targetedLabel || leftTargeted)) {
      if (state.targetedLabel && leftTargeted) {
        text = `🦾 L: ${state.targetedLabel} | R: ${leftTargeted} — [${grabKey}] Grab`;
      } else if (leftTargeted) {
        text = `🦾 R: ${leftTargeted} — [${grabKey}] Grab`;
      } else if (hasDualArms) {
        text = `🦾 L: ${state.targetedLabel} — [${grabKey}] Grab`;
      } else {
        text = `[${grabKey}] Grab ${state.targetedLabel}`;
      }
      modeClass = 'mode-grab';
    } else if (!state.isOnFoot && state.inSchoolZone) {
      text = '🏫 SCHOOL DROP-OFF BAY — Bring Kids Here!';
      modeClass = 'mode-school-hint';
    } else if (!state.isOnFoot && state.inHospitalZone) {
      text = '🏥 HOSPITAL ER BAY — Bring Patients Here!';
      modeClass = 'mode-hospital-hint';
    } else if (!state.isOnFoot && state.inLifeguardZone) {
      text = '🛟 LIFEGUARD SAFE BEACH — Bring Rescued Swimmers Here!';
      modeClass = 'mode-lifeguard-hint';
    } else if (!state.isOnFoot && state.inTaxiZoneLabel) {
      text = `🚕 TAXI DROP-OFF — ${state.inTaxiZoneLabel}`;
      modeClass = 'mode-taxi-hint';
    } else if (!state.isOnFoot && state.inSkiPatrolZone) {
      text = '⛑️ SKI PATROL FIRST AID — Stop & Honk [H] to drop off Stranded Skiers!';
      modeClass = 'mode-ski-patrol';
    } else if (!state.isOnFoot && state.inSummitLodgeZone) {
      text = '🏔️ SUMMIT APRÈS-SKI LODGE — Stop & Honk [H] for VIP Shuttle Drop-Off!';
      modeClass = 'mode-summit-lodge';
    } else if (!state.isOnFoot && state.inChaletShuttleZone) {
      text = '☕ VILLAGE HOT CHOC CHALET — Stop & Honk [H] for VIP Shuttle Drop-Off!';
      modeClass = 'mode-chalet-shuttle';
    } else if (!state.isOnFoot && state.inLaunchPadZone) {
      text = '🛸 [H] HONK TO BEAM UP ALIENS!';
      modeClass = 'mode-launch-pad';
    } else if (!state.isOnFoot && state.inContainmentZone) {
      text = '☢️ [H] HONK TO DELIVER HAZMAT SCIENTISTS!';
      modeClass = 'mode-containment';
    } else if (!state.isOnFoot && state.inSmuggleDropZone) {
      text = '🕵️ [H] HONK FOR SECRET DROP (+$220)!';
      modeClass = 'mode-smuggle-drop';
    } else if (!state.isOnFoot && state.inSecurityDropZone) {
      text = '🕶️ [H] HONK TO TURN IN NUTTER (+$120, -25 Menace)!';
      modeClass = 'mode-security-drop';
    }

    const sig = `${text}|${modeClass}`;
    if (sig === this.lastContextPromptSig) {
      return;
    }
    this.lastContextPromptSig = sig;

    if (text) {
      this.contextPromptEl.textContent = text;
      this.contextPromptEl.className = `bts-context-prompt visible ${modeClass}`;
    } else {
      this.contextPromptEl.className = 'bts-context-prompt';
    }
  }

  private updateTruckDurability(state: GameHudState): void {
    const isBorrowedCar =
      !state.isOnFoot &&
      Boolean(state.drivingVehicleLabel) &&
      state.drivingVehicleHp !== undefined &&
      state.drivingVehicleMaxHp !== undefined &&
      state.drivingVehicleMaxHp > 0;
    const showTruckHp = !state.isOnFoot && !state.drivingVehicleLabel;
    const showBar = showTruckHp || isBorrowedCar;

    const rawMaxHp = isBorrowedCar ? state.drivingVehicleMaxHp! : state.truckMaxHp;
    const rawHp = isBorrowedCar ? state.drivingVehicleHp! : state.truckHp;
    const maxHp = Math.max(1, Math.round(rawMaxHp));
    const hp = Math.max(0, Math.min(maxHp, Math.round(rawHp)));
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    const tier = pct < 35 ? 'crit' : pct < 65 ? 'warn' : 'ok';
    const showDepotHint = !isBorrowedCar && hp < maxHp;
    const sig = showBar
      ? `${isBorrowedCar ? 'car' : 'truck'}|${hp}/${maxHp}|${tier}|${showDepotHint ? 1 : 0}`
      : '0';

    if (sig === this.lastTruckHpSig) {
      return;
    }
    this.lastTruckHpSig = sig;
    this.truckHpCardEl.classList.toggle('visible', showBar);
    if (!showBar) {
      return;
    }

    this.truckHpLabelEl.textContent = isBorrowedCar ? '🚗 CAR CONDITION' : '🚛 TRUCK CONDITION';
    this.truckHpValEl.textContent = `${hp} / ${maxHp}`;
    this.truckHpFillEl.style.width = `${pct.toFixed(1)}%`;
    this.truckHpFillEl.classList.toggle('hp-warn', tier === 'warn');
    this.truckHpFillEl.classList.toggle('hp-crit', tier === 'crit');
    this.truckHpCardEl.classList.toggle('hp-warn', tier === 'warn');
    this.truckHpCardEl.classList.toggle('hp-crit', tier === 'crit');
    this.truckHpHintEl.classList.toggle('visible', showDepotHint);
    this.truckHpHintEl.classList.toggle('crit', tier === 'crit');
  }

  private updateHealthAndStealth(state: GameHudState): void {
    const maxHp = Math.max(1, Math.round(state.playerMaxHp));
    const hp = Math.max(0, Math.min(maxHp, Math.round(state.playerHp)));
    const showHealth = state.isOnFoot || hp < maxHp;
    const isHidden = state.isOnFoot && state.isHidden;
    const healthSig = `${showHealth ? 1 : 0}|${hp}/${maxHp}`;

    if (healthSig !== this.lastHealthSig) {
      this.lastHealthSig = healthSig;
      this.healthRowEl.classList.toggle('visible', showHealth);
      if (showHealth) {
        const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
        this.healthValEl.textContent = `${hp} / ${maxHp} HP`;
        this.healthFillEl.style.width = `${pct.toFixed(1)}%`;
        this.healthFillEl.classList.toggle('hp-warn', pct >= 30 && pct < 60);
        this.healthFillEl.classList.toggle('hp-crit', pct < 30);
      }
    }

    // On-Foot Stamina Bar right beneath On-Foot HP bar
    const maxStam = Math.max(1, Math.round(state.playerMaxStamina));
    const stam = Math.max(0, Math.min(maxStam, Math.round(state.playerStamina)));
    const stamPct = Math.max(0, Math.min(100, (stam / maxStam) * 100));
    const stamLow = stamPct < 25;
    const stamSig = state.isOnFoot ? `1|${stam}/${maxStam}|${stamLow ? 1 : 0}` : '0';

    if (stamSig !== this.lastStaminaSig) {
      this.lastStaminaSig = stamSig;
      this.staminaCardEl.classList.toggle('visible', state.isOnFoot);
      if (state.isOnFoot) {
        this.staminaValEl.textContent = `${stam} / ${maxStam}`;
        this.staminaFillEl.style.width = `${stamPct.toFixed(1)}%`;
        this.staminaCardEl.classList.toggle('stamina-low', stamLow);
      }
    }

    if (isHidden !== this.lastIsHidden) {
      this.lastIsHidden = isHidden;
      this.hiddenBadgeEl.classList.toggle('visible', isHidden);
    }
  }

  private updateChecklist(objectives: ShiftObjective[]): void {
    let sig = '';
    for (const obj of objectives) {
      sig += `${obj.id}:${obj.current}/${obj.target}:${obj.completed ? 1 : 0}:${obj.isMischief ? 1 : 0}|`;
    }
    if (sig === this.lastObjectivesSig) {
      return;
    }
    this.lastObjectivesSig = sig;

    this.checklistBodyEl.replaceChildren();

    if (objectives.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'bts-objective-empty';
      empty.textContent = 'No shift tasks yet.';
      this.checklistBodyEl.appendChild(empty);
      return;
    }

    for (const obj of objectives) {
      const row = document.createElement('div');
      row.className = 'bts-objective-row';
      if (obj.isMischief) {
        row.classList.add('is-mischief');
      }
      if (obj.completed) {
        row.classList.add('completed');
      }

      const left = document.createElement('div');
      left.className = 'bts-objective-left';

      const check = document.createElement('span');
      check.className = 'bts-obj-check';
      check.textContent = obj.completed ? '☑' : '☐';

      const label = document.createElement('span');
      label.className = 'bts-obj-label';
      label.textContent = obj.label;

      left.append(check, label);

      const right = document.createElement('div');
      right.className = 'bts-obj-right';

      if (obj.isMischief) {
        const tag = document.createElement('span');
        tag.className = 'bts-mischief-tag';
        tag.title = 'Mischief Objective';
        tag.textContent = '😈';
        right.appendChild(tag);
      }

      const progress = document.createElement('span');
      progress.className = 'bts-obj-progress';
      progress.textContent = `${Math.min(obj.current, obj.target)} / ${obj.target}`;
      right.appendChild(progress);

      row.append(left, right);
      this.checklistBodyEl.appendChild(row);
    }
  }

  private updateShiftSummary(summary: ShiftSummaryData | null): void {
    if (!summary) {
      if (this.lastSummarySig !== '') {
        this.lastSummarySig = '';
        this.modalBackdropEl.classList.remove('visible');
        if (this.activeModalKind === 'summary') {
          this.clearModalFocus();
        }
      }
      return;
    }

    const wasHidden = this.lastSummarySig === '';
    const sig = `${summary.binsEmptied}|${summary.officialPay}|${summary.mischiefBonus}|${summary.totalPay}|${summary.menaceRank}|${summary.localsBinned}|${summary.propsStolen}|${summary.structuresSmashed}`;
    if (sig === this.lastSummarySig) {
      return;
    }
    this.lastSummarySig = sig;

    this.modalRankEl.textContent = summary.menaceRank;
    this.modalOfficialPayEl.textContent = formatMoney(summary.officialPay);
    this.modalMischiefBonusEl.textContent = `+${formatMoney(summary.mischiefBonus)}`;
    this.modalTotalPayEl.textContent = formatMoney(summary.totalPay);
    this.modalBinsEl.textContent = `${summary.binsEmptied}`;
    this.modalLocalsEl.textContent = `${summary.localsBinned}`;
    this.modalPropsEl.textContent = `${summary.propsStolen}`;
    this.modalStructuresEl.textContent = `${summary.structuresSmashed}`;

    this.modalBackdropEl.classList.add('visible');
    this.syncModalFocus('summary', wasHidden);
  }

  private updateTipDumpModal(modal: TipDumpModalData | null): void {
    if (!modal) {
      if (this.lastTipModalSig !== '') {
        this.lastTipModalSig = '';
        this.tipBackdropEl.classList.remove('visible');
        if (this.activeModalKind === 'tip') {
          this.clearModalFocus();
        }
      }
      return;
    }

    const wasHidden = this.lastTipModalSig === '';
    const dumpedPct = Math.max(0, Math.round(modal.dumpedFill));
    const sig = `${dumpedPct}|${modal.binsCollected}/${modal.totalTownBins}|${modal.allBinsCollected ? 1 : 0}|${Math.round(modal.projectedShiftPay)}|${Math.round(modal.fullShiftPay)}|${Math.round(modal.sideJobPayThisShift)}|${modal.earlyPenaltyApplies ? 1 : 0}|${modal.tipClosedForNight ? 1 : 0}`;
    if (sig === this.lastTipModalSig) {
      return;
    }
    this.lastTipModalSig = sig;
    this.currentTipAllBins = modal.allBinsCollected;
    this.currentTipClosedForNight = modal.tipClosedForNight;

    this.tipNightBannerEl.classList.toggle('visible', modal.tipClosedForNight);

    this.tipSubtitleEl.textContent =
      dumpedPct > 0 ? `Dumped ${dumpedPct}% Hopper Load` : 'Tip Zone Check-In';

    const pct =
      modal.totalTownBins > 0
        ? Math.max(0, Math.min(100, Math.round((modal.binsCollected / modal.totalTownBins) * 100)))
        : 0;
    this.tipBinsTitleEl.textContent = `Bins Collected: ${modal.binsCollected} / ${modal.totalTownBins}`;
    this.tipProgressFillEl.style.width = `${pct}%`;
    this.tipProgressPctEl.textContent = `${pct}% Complete`;

    this.tipProjectedPayEl.textContent = formatMoney(modal.projectedShiftPay);
    this.tipFullPayEl.textContent = formatMoney(modal.fullShiftPay);

    if (modal.sideJobPayThisShift > 0) {
      this.tipSideJobRowEl.style.display = 'flex';
      this.tipSideJobPayEl.textContent = `+${formatMoney(modal.sideJobPayThisShift)}`;
    } else {
      this.tipSideJobRowEl.style.display = 'none';
    }

    if (modal.binsCollected <= 0) {
      this.tipPayNoteEl.className = 'bts-tip-pay-note note-zero';
      this.tipPayNoteEl.textContent = '⚠️ 0 bins collected = $0 shift pay';
    } else if (modal.earlyPenaltyApplies) {
      this.tipPayNoteEl.className = 'bts-tip-pay-note note-warn';
      this.tipPayNoteEl.textContent = '⚠️ Ending early reduces shift pay!';
    } else {
      this.tipPayNoteEl.className = 'bts-tip-pay-note note-full';
      this.tipPayNoteEl.textContent = '🎉 100% Town Completion Bonus Unlocked!';
    }

    if (modal.tipClosedForNight) {
      const finalPay = modal.allBinsCollected ? modal.fullShiftPay : modal.projectedShiftPay;
      this.tipPrimaryBtn.className = 'bts-btn bts-btn-primary-gold';
      this.tipPrimaryBtn.textContent = `🌙 End Shift & Go to Garage (${formatMoney(finalPay)})`;
      this.tipSecondaryBtn.style.display = 'none';
    } else if (!modal.allBinsCollected) {
      this.tipPrimaryBtn.className = 'bts-btn bts-btn-primary-green';
      this.tipPrimaryBtn.textContent = '🚚 Continue Shift (Collect Remaining Bins)';
      this.tipSecondaryBtn.style.display = '';
      this.tipSecondaryBtn.className = 'bts-btn bts-btn-muted';
      this.tipSecondaryBtn.textContent = `End Shift Early (${formatMoney(modal.projectedShiftPay)})`;
    } else {
      this.tipPrimaryBtn.className = 'bts-btn bts-btn-primary-gold';
      this.tipPrimaryBtn.textContent = `💰 End Shift & Collect Full Pay (${formatMoney(modal.fullShiftPay)})!`;
      this.tipSecondaryBtn.style.display = '';
      this.tipSecondaryBtn.className = 'bts-btn bts-btn-muted';
      this.tipSecondaryBtn.textContent = 'Keep Cruising Around';
    }

    this.tipBackdropEl.classList.add('visible');
    this.syncModalFocus('tip', wasHidden);
  }

  private updateDepotModal(modal: DepotModalData | null): void {
    if (!modal) {
      if (this.lastDepotModalSig !== '') {
        this.lastDepotModalSig = '';
        this.depotBackdropEl.classList.remove('visible');
        if (this.activeModalKind === 'depot') {
          this.clearModalFocus();
        }
      }
      return;
    }

    const wasHidden = this.lastDepotModalSig === '';
    const upgradeSig = UPGRADE_CATALOG.map((def) => modal.upgrades[def.id] ?? 0).join(',');
    const hp = Math.max(0, Math.round(modal.truckHp));
    const maxHp = Math.max(1, Math.round(modal.truckMaxHp));
    const repairCost = Math.max(0, Math.round(modal.repairCost));
    const depotDebt = Math.max(0, Math.round(modal.debt ?? 0));
    const blueprintsStolen = Boolean(modal.singularityBlueprintsStolen);
    const energyTechStolen = Boolean(modal.energyWeaponTechStolen);
    const ufoTractorStolen = Boolean(modal.ufoTractorBlueprintsStolen);
    const ownedOutfits = modal.ownedOutfits ?? ['default'];
    const equippedOutfit = modal.equippedOutfit ?? 'default';
    const sig = `${Math.round(modal.bankCash)}|${depotDebt}|${hp}/${maxHp}|${repairCost}|${modal.binsCollected}/${modal.totalTownBins}|${modal.allBinsCollected ? 1 : 0}|${Math.round(modal.projectedShiftPay)}|${modal.earlyPenaltyApplies ? 1 : 0}|${modal.tipClosedForNight ? 1 : 0}|${blueprintsStolen ? 1 : 0}|${energyTechStolen ? 1 : 0}|${ufoTractorStolen ? 1 : 0}|${equippedOutfit}|${ownedOutfits.join(',')}|${this.depotActiveTab}|${upgradeSig}`;

    if (sig === this.lastDepotModalSig) {
      return;
    }
    this.lastDepotModalSig = sig;

    this.depotBankCashEl.textContent = `Banked Cash: ${formatMoney(modal.bankCash)}`;
    if (depotDebt > 0) {
      this.depotDebtEl.textContent = `Council Debt: -${formatMoney(depotDebt)}`;
      this.depotDebtEl.classList.add('visible');
    } else {
      this.depotDebtEl.classList.remove('visible');
    }

    // Truck Repair Card
    const hpPct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    this.depotRepairValEl.textContent = `${hp} / ${maxHp} HP`;
    this.depotRepairFillEl.style.width = `${hpPct.toFixed(1)}%`;
    this.depotRepairFillEl.classList.toggle('hp-warn', hpPct >= 35 && hpPct < 65);
    this.depotRepairFillEl.classList.toggle('hp-crit', hpPct < 35);

    if (repairCost > 0) {
      const canAffordRepair = modal.bankCash >= repairCost;
      this.depotRepairBtn.style.display = '';
      this.depotRepairBtn.disabled = false;
      if (canAffordRepair) {
        this.depotRepairBtn.removeAttribute('aria-disabled');
        this.depotRepairBtn.className = 'bts-depot-repair-btn';
      } else {
        this.depotRepairBtn.setAttribute('aria-disabled', 'true');
        this.depotRepairBtn.className = 'bts-depot-repair-btn is-unaffordable';
      }
      this.depotRepairBtn.textContent = `🔧 Repair Bin Truck (-${formatMoney(repairCost)})`;
      this.depotMintBadgeEl.classList.remove('visible');
    } else {
      this.depotRepairBtn.style.display = 'none';
      this.depotRepairBtn.disabled = true;
      this.depotRepairBtn.removeAttribute('aria-disabled');
      this.depotMintBadgeEl.classList.add('visible');
    }

    // Construct SaveProgressData proxy for authoritative getUpgradeRequirementLock checks
    const saveProxy: SaveProgressData = {
      version: 1,
      bankCash: modal.bankCash,
      debt: depotDebt,
      shiftNumber: 1,
      totalBinsAllTime: 0,
      upgrades: modal.upgrades,
      unlockedNeighborhoods: ['sunnyvale'],
      selectedNeighborhood: 'sunnyvale',
      startInJailNextShift: false,
      singularityBlueprintsStolen: blueprintsStolen,
      energyWeaponTechStolen: energyTechStolen,
      ufoTractorBlueprintsStolen: ufoTractorStolen,
      ownedOutfits,
      equippedOutfit,
    };

    // Upgrades Grid (ALL upgrades from UPGRADE_CATALOG — keep every button focusable via aria-disabled!)
    for (const def of UPGRADE_CATALOG) {
      const refs = this.depotUpgradeCards.get(def.id);
      if (!refs) continue;

      const level = Math.max(0, Math.min(def.maxLevel, modal.upgrades[def.id] ?? 0));
      const isMaxed = level >= def.maxLevel;
      const nextCost = isMaxed ? 0 : (def.costs[level] ?? 0);
      const lockReason = isMaxed ? null : getUpgradeRequirementLock(saveProxy, def.id);
      const isBlueprintVerified =
        !isMaxed &&
        !lockReason &&
        ((def.id === 'compactorTier' && level === 2 && blueprintsStolen) ||
          (def.id === 'armTractorUnlocked' && level === 0 && ufoTractorStolen) ||
          (def.id === 'armLaserUnlocked' && level === 0 && energyTechStolen));
      const canAfford = !isMaxed && !lockReason && modal.bankCash >= nextCost;

      refs.cardEl.classList.toggle('is-maxed', isMaxed);
      refs.cardEl.classList.toggle('is-locked', Boolean(lockReason));

      refs.pipsEl.replaceChildren();
      for (let i = 0; i < def.maxLevel; i++) {
        const pip = document.createElement('span');
        pip.className = i < level ? 'bts-upgrade-pip filled' : 'bts-upgrade-pip';
        pip.textContent = i < level ? '●' : '○';
        refs.pipsEl.appendChild(pip);
      }

      if (isMaxed) {
        refs.nextLabelEl.textContent = '★ Max Level Reached!';
        refs.buyBtn.disabled = false;
        refs.buyBtn.setAttribute('aria-disabled', 'true');
        refs.buyBtn.dataset.state = 'maxed';
        refs.buyBtn.dataset.lockReason = '';
        refs.buyBtn.className = 'bts-upgrade-buy-btn is-maxed';
        refs.buyBtn.textContent = 'MAXED';
      } else if (lockReason) {
        refs.nextLabelEl.textContent = `🔒 ${lockReason}`;
        refs.buyBtn.disabled = false;
        refs.buyBtn.setAttribute('aria-disabled', 'true');
        refs.buyBtn.dataset.state = 'locked';
        refs.buyBtn.dataset.lockReason = lockReason;
        refs.buyBtn.className = 'bts-upgrade-buy-btn is-locked';
        if (def.id === 'compactorTier') {
          refs.buyBtn.textContent = '🔒 Needs Singularity Blueprints';
        } else if (def.id === 'armTractorUnlocked') {
          refs.buyBtn.textContent =
            modal.upgrades.armTier < 3
              ? '🔒 Needs Arm Lv3+'
              : '🔒 Needs Planet Xenon-9 Blueprints';
        } else if (def.id === 'armLaserUnlocked') {
          refs.buyBtn.textContent =
            modal.upgrades.armTier < 3
              ? '🔒 Needs Arm Lv3+'
              : '🔒 Needs Hangar 23 Safe Blueprints';
        } else if (def.id === 'mechJetpackUnlocked') {
          refs.buyBtn.textContent = '🔒 Unlock Bin-Mech First';
        } else {
          refs.buyBtn.textContent = '🔒 Locked — See Requirement';
        }
      } else if (isBlueprintVerified) {
        const nextTierLabel = def.levelLabels[level] ?? `Level ${level + 1}`;
        refs.nextLabelEl.textContent = `Next (Lv ${level + 1}): ${nextTierLabel}`;
        refs.buyBtn.disabled = false;
        refs.buyBtn.dataset.lockReason = '';
        if (canAfford) {
          refs.buyBtn.removeAttribute('aria-disabled');
          refs.buyBtn.dataset.state = 'buy';
          refs.buyBtn.className = 'bts-upgrade-buy-btn is-verified';
        } else {
          refs.buyBtn.setAttribute('aria-disabled', 'true');
          refs.buyBtn.dataset.state = 'unaffordable';
          refs.buyBtn.className = 'bts-upgrade-buy-btn is-dimmed is-unaffordable';
        }
        refs.buyBtn.textContent = `📄 Blueprints Verified — Buy (${formatMoney(nextCost)})`;
      } else {
        const nextTierLabel = def.levelLabels[level] ?? `Level ${level + 1}`;
        refs.nextLabelEl.textContent = `Next (Lv ${level + 1}): ${nextTierLabel}`;
        refs.buyBtn.disabled = false;
        refs.buyBtn.dataset.lockReason = '';
        if (canAfford) {
          refs.buyBtn.removeAttribute('aria-disabled');
          refs.buyBtn.dataset.state = 'buy';
          refs.buyBtn.className = 'bts-upgrade-buy-btn';
        } else {
          refs.buyBtn.setAttribute('aria-disabled', 'true');
          refs.buyBtn.dataset.state = 'unaffordable';
          refs.buyBtn.className = 'bts-upgrade-buy-btn is-dimmed is-unaffordable';
        }
        refs.buyBtn.textContent = `Buy (${formatMoney(nextCost)})`;
      }
    }

    // Sync Driver Wardrobe tab outfits inside Depot
    this.syncOutfitCards(this.depotOutfitCards, modal.bankCash, ownedOutfits, equippedOutfit);

    // Depot Footer Status & Buttons
    if (modal.tipClosedForNight) {
      this.depotBinsNoteEl.className = 'bts-depot-bins-note curfew';
      this.depotBinsNoteEl.textContent = `🌙 Past 9PM Curfew • Bins: ${modal.binsCollected}/${modal.totalTownBins}`;
    } else if (modal.allBinsCollected) {
      this.depotBinsNoteEl.className = 'bts-depot-bins-note';
      this.depotBinsNoteEl.textContent = `🎉 All ${modal.totalTownBins} Bins Collected! Full Pay Ready!`;
    } else {
      this.depotBinsNoteEl.className = 'bts-depot-bins-note';
      this.depotBinsNoteEl.textContent = `Bins Collected: ${modal.binsCollected} / ${modal.totalTownBins}`;
    }

    const highlightEndShift = modal.allBinsCollected || modal.tipClosedForNight;
    this.depotCloseBtn.disabled = false;
    this.depotEndShiftBtn.classList.toggle('highlighted', highlightEndShift);
    this.depotEndShiftBtn.textContent = `🏁 Return Truck & End Shift (${formatMoney(modal.projectedShiftPay)})`;

    this.depotBackdropEl.classList.add('visible');
    this.syncModalFocus('depot', wasHidden);
  }

  private updateUpgradeShopModal(modal: UpgradeShopModalData | null): void {
    if (!modal) {
      if (this.lastShopModalSig !== '') {
        this.lastShopModalSig = '';
        this.shopBackdropEl.classList.remove('visible');
        if (this.activeModalKind === 'shop') {
          this.clearModalFocus();
        }
      }
      return;
    }

    const wasHidden = this.lastShopModalSig === '';
    const unlockedList = modal.unlockedNeighborhoods ?? ['sunnyvale'];
    const unlockedSig = unlockedList.join(',');
    const penaltyFee = Math.max(0, Math.round(modal.penaltyFee ?? 0));
    const penaltyReason = modal.penaltyReason ?? '';
    const grossEarnings = Math.max(0, Math.round(modal.grossShiftEarnings ?? modal.lastShiftEarnings));
    const jailFine = Math.max(0, Math.round(modal.jailFine ?? 0));
    const debtPaid = Math.max(0, Math.round(modal.debtPaid ?? 0));
    const bankCashAppliedToDebt = Math.max(0, Math.round(modal.bankCashAppliedToDebt ?? 0));
    const debtInterestAdded = Math.max(0, Math.round(modal.debtInterestAdded ?? 0));
    const remainingDebt = Math.max(0, Math.round(modal.remainingDebt ?? modal.debt ?? 0));
    const debtPaidFromShiftPay = Math.max(0, debtPaid - bankCashAppliedToDebt);
    const showDebtBreakdown =
      debtPaid > 0 ||
      bankCashAppliedToDebt > 0 ||
      debtInterestAdded > 0 ||
      remainingDebt > 0 ||
      jailFine > 0;
    const netCashBanked =
      modal.grossShiftEarnings !== undefined &&
      Math.round(modal.lastShiftEarnings) !== grossEarnings
        ? Math.max(0, Math.round(modal.lastShiftEarnings))
        : Math.max(0, grossEarnings - penaltyFee - debtPaidFromShiftPay);

    const sig = `${Math.round(modal.bankCash)}|${modal.shiftNumber}|${Math.round(modal.lastShiftEarnings)}|${grossEarnings}|${jailFine}|${debtPaid}|${bankCashAppliedToDebt}|${debtInterestAdded}|${remainingDebt}|${modal.lastShiftBins}/${modal.lastShiftTotalBins}|${penaltyFee}|${penaltyReason}|${unlockedSig}|${modal.selectedNeighborhood}|${modal.newlyUnlockedNeighborhood ?? ''}|${modal.wasArrested ? 1 : 0}|${modal.savedFlash ? 1 : 0}`;
    if (sig === this.lastShopModalSig) {
      return;
    }
    this.lastShopModalSig = sig;

    this.shopTitleEl.textContent = `💰 SHIFT #${modal.shiftNumber} PAYCHECK & REPORT CARD`;
    this.shopBankCashEl.textContent = `Banked Cash: ${formatMoney(modal.bankCash)}`;
    if (showDebtBreakdown) {
      this.shopEarnedEl.textContent = `+${formatMoney(netCashBanked)} Net Cash Banked`;
    } else {
      const netEarned = Math.round(modal.lastShiftEarnings) - penaltyFee;
      this.shopEarnedEl.textContent =
        netEarned >= 0
          ? `+${formatMoney(netEarned)} Net Shift Pay`
          : `${formatMoney(netEarned)} Net Shift Pay`;
    }

    if (remainingDebt > 0) {
      this.shopDebtPillEl.textContent = `Debt: -${formatMoney(remainingDebt)}`;
      this.shopDebtPillEl.classList.add('visible');
    } else {
      this.shopDebtPillEl.classList.remove('visible');
    }

    this.shopArrestedBannerEl.classList.toggle('visible', Boolean(modal.wasArrested));
    if (modal.newlyUnlockedNeighborhood === 'area51') {
      this.shopUnlockBannerEl.textContent =
        '🛸 NEW NEIGHBOURHOOD UNLOCKED: SECTOR 51 SECRET BASE!';
      this.shopUnlockBannerEl.classList.add('visible');
    } else if (modal.newlyUnlockedNeighborhood === 'alpine') {
      this.shopUnlockBannerEl.textContent =
        '🏔️ NEW NEIGHBOURHOOD UNLOCKED: MT. SNOWY ALPINE RESORT!';
      this.shopUnlockBannerEl.classList.add('visible');
    } else if (modal.newlyUnlockedNeighborhood === 'bayside') {
      this.shopUnlockBannerEl.textContent =
        '🏖️ NEW NEIGHBOURHOOD UNLOCKED: BAYSIDE HEIGHTS!';
      this.shopUnlockBannerEl.classList.add('visible');
    } else {
      this.shopUnlockBannerEl.classList.remove('visible');
    }

    // Bins Collected Report Bar
    const pct =
      modal.lastShiftTotalBins > 0
        ? Math.max(
            0,
            Math.min(100, Math.round((modal.lastShiftBins / modal.lastShiftTotalBins) * 100)),
          )
        : 0;
    this.shopBinsTitleEl.textContent = `Bins Collected: ${modal.lastShiftBins} / ${modal.lastShiftTotalBins}`;
    this.shopBinsFillEl.style.width = `${pct}%`;
    this.shopBinsPctEl.textContent = `${pct}% Complete`;

    // Paycheck Receipt Rows (including Shift Payoff, Banked Auto-Pay & 10% Daily Debt Interest)
    this.shopBaseEarningsLabelEl.textContent = showDebtBreakdown
      ? 'Gross Shift Earnings'
      : 'Base Shift Earnings';
    this.shopBaseEarningsEl.textContent = `+${formatMoney(grossEarnings)}`;

    if (jailFine > 0) {
      this.shopJailFineRowEl.style.display = 'flex';
      this.shopJailFineValEl.textContent = `-${formatMoney(jailFine)}`;
    } else {
      this.shopJailFineRowEl.style.display = 'none';
    }

    if (penaltyFee > 0) {
      this.shopPenaltyRowEl.style.display = 'flex';
      this.shopPenaltyLabelEl.textContent = `⚠️ ${penaltyReason || 'Council Penalty Fee'}`;
      this.shopPenaltyValEl.textContent = `-${formatMoney(penaltyFee)}`;
    } else {
      this.shopPenaltyRowEl.style.display = 'none';
    }

    if (debtPaidFromShiftPay > 0) {
      this.shopDebtPaidRowEl.style.display = 'flex';
      this.shopDebtPaidLabelEl.textContent =
        bankCashAppliedToDebt > 0
          ? '💳 Shift Pay Applied to Debt'
          : '💳 Automatically Paid Toward Debt';
      this.shopDebtPaidValEl.textContent = `-${formatMoney(debtPaidFromShiftPay)}`;
    } else {
      this.shopDebtPaidRowEl.style.display = 'none';
    }

    if (bankCashAppliedToDebt > 0) {
      this.shopBankDebtAutoPayRowEl.style.display = 'flex';
      this.shopBankDebtAutoPayValEl.textContent = `-${formatMoney(bankCashAppliedToDebt)}`;
    } else {
      this.shopBankDebtAutoPayRowEl.style.display = 'none';
    }

    if (debtInterestAdded > 0) {
      this.shopDebtInterestRowEl.style.display = 'flex';
      this.shopDebtInterestValEl.textContent = `+${formatMoney(debtInterestAdded)} → Remaining Debt: ${formatMoney(remainingDebt)}`;
    } else {
      this.shopDebtInterestRowEl.style.display = 'none';
    }

    if (showDebtBreakdown) {
      this.shopNetBankedRowEl.style.display = 'flex';
      this.shopNetBankedValEl.textContent = `+${formatMoney(netCashBanked)}`;

      if (remainingDebt > 0) {
        this.shopRemainingDebtRowEl.style.display = 'flex';
        this.shopRemainingDebtRowEl.className = 'bts-receipt-row debt-remaining';
        this.shopRemainingDebtValEl.textContent = `-${formatMoney(remainingDebt)}`;
      } else if (debtPaid > 0 || bankCashAppliedToDebt > 0) {
        this.shopRemainingDebtRowEl.style.display = 'flex';
        this.shopRemainingDebtRowEl.className = 'bts-receipt-row debt-cleared';
        this.shopRemainingDebtValEl.textContent = '✓ DEBT CLEARED!';
      } else {
        this.shopRemainingDebtRowEl.style.display = 'none';
      }
    } else {
      this.shopNetBankedRowEl.style.display = 'none';
      this.shopRemainingDebtRowEl.style.display = 'none';
    }

    this.shopBankTotalEl.textContent = formatMoney(modal.bankCash);

    // Neighbourhood Selector Cards (Sunnyvale / Bayside / Alpine)
    this.shopNeighborhoodSectionEl.classList.add('visible');
    for (const def of NEIGHBORHOOD_CATALOG) {
      const refs = this.shopNeighborhoodBtns.get(def.id);
      if (!refs) continue;
      const isUnlocked = unlockedList.includes(def.id);
      refs.btn.disabled = !isUnlocked;
      refs.btn.classList.toggle('locked', !isUnlocked);
      refs.btn.classList.toggle('selected', isUnlocked && def.id === modal.selectedNeighborhood);
      refs.activeTag.textContent = isUnlocked ? '✓ SELECTED' : '🔒 LOCKED';
      refs.activeTag.style.display = !isUnlocked ? 'inline-block' : '';
      refs.lockNoteEl.classList.toggle('visible', !isUnlocked);
    }

    this.shopBackdropEl.classList.add('visible');
    this.syncModalFocus('shop', wasHidden);
  }

  private updatePauseModal(state: GameHudState): void {
    const showPause =
      state.isPaused &&
      !this.wardrobeModalOpen &&
      !state.tipDumpModal &&
      !state.depotModal &&
      !state.upgradeShopModal &&
      !state.shiftSummary;

    if (!showPause) {
      if (this.lastPauseModalSig !== '') {
        this.lastPauseModalSig = '';
        this.pauseBackdropEl.classList.remove('visible');
        if (this.activeModalKind === 'pause') {
          this.clearModalFocus();
        }
      }
      return;
    }

    const wasHidden = this.lastPauseModalSig === '';
    const sig = `1|${state.audioMuted ? 1 : 0}|${state.bloomEnabled ? 1 : 0}|${state.showArmRangeCircles ? 1 : 0}|${state.bloodAndGore ? 1 : 0}|${state.graphicsQuality}|${state.showFpsCounter ? 1 : 0}|${state.neighborhoodName}|${state.binsCollected}/${state.totalTownBins}`;
    if (sig !== this.lastPauseModalSig) {
      this.lastPauseModalSig = sig;

      this.pauseGraphicsBtn.textContent = formatPauseGraphicsLabel(state.graphicsQuality);
      this.pauseFpsBtn.textContent = state.showFpsCounter
        ? '📊 FPS Counter: ON'
        : '📊 FPS Counter: OFF';
      this.pauseArmCirclesBtn.textContent = state.showArmRangeCircles
        ? '🎯 Arm Range Circles: ON'
        : '🎯 Arm Range Circles: OFF';
      this.pauseBloodGoreBtn.textContent = state.bloodAndGore
        ? '🩸 Blood & Gore: ON'
        : '🩸 Blood & Gore: OFF';
      this.pauseMuteBtn.textContent = state.audioMuted
        ? '🔇 Unmute Audio'
        : '🔊 Mute Audio';
      this.pauseBloomBtn.textContent = state.bloomEnabled
        ? '✨ Bloom: ON'
        : '✨ Bloom: OFF';

      const hoodTitle = state.neighborhoodName
        ? `🗺️ ${state.neighborhoodName.toUpperCase()}`
        : '🗺️ NEIGHBOURHOOD MAP';
      this.pauseMapTitleEl.textContent = hoodTitle;
      this.pauseMapBinsEl.textContent = `Bins: ${state.binsCollected} / ${state.totalTownBins}`;

      this.pauseBackdropEl.classList.add('visible');
      this.syncModalFocus('pause', wasHidden);
    }

    // Keep Full Neighbourhood Map live & crisp whenever paused (~20 Hz; immediate on open & waypoint click)
    this.pauseClearWaypointBtn.disabled = !state.minimap?.waypoint;
    if (state.minimap) {
      const now = performance.now();
      if (wasHidden || this.lastPauseMapDrawMs === 0 || now - this.lastPauseMapDrawMs >= 50) {
        this.lastPauseMapDrawMs = now;
        this.drawFullMap(state.minimap, now);
      }
    }
  }

  private getActiveModalKind(): 'pause' | 'tip' | 'depot' | 'wardrobe' | 'shop' | 'summary' | null {
    if (this.tipBackdropEl.classList.contains('visible')) return 'tip';
    if (this.wardrobeBackdropEl.classList.contains('visible')) return 'wardrobe';
    if (this.depotBackdropEl.classList.contains('visible')) return 'depot';
    if (this.shopBackdropEl.classList.contains('visible')) return 'shop';
    if (this.modalBackdropEl.classList.contains('visible')) return 'summary';
    if (this.pauseBackdropEl.classList.contains('visible')) return 'pause';
    return null;
  }

  private getEnabledModalButtons(
    kind: 'pause' | 'tip' | 'depot' | 'wardrobe' | 'shop' | 'summary',
  ): HTMLButtonElement[] {
    if (kind === 'pause') {
      return [
        this.pauseResumeBtn,
        this.pauseGraphicsBtn,
        this.pauseFpsBtn,
        this.pauseArmCirclesBtn,
        this.pauseBloodGoreBtn,
        this.pauseMuteBtn,
        this.pauseBloomBtn,
        this.pauseMainMenuBtn,
      ].filter((btn) => !btn.disabled && btn.style.display !== 'none');
    }

    if (kind === 'tip') {
      const list: HTMLButtonElement[] = [];
      if (!this.tipPrimaryBtn.disabled && this.tipPrimaryBtn.style.display !== 'none') {
        list.push(this.tipPrimaryBtn);
      }
      if (!this.tipSecondaryBtn.disabled && this.tipSecondaryBtn.style.display !== 'none') {
        list.push(this.tipSecondaryBtn);
      }
      return list;
    }

    if (kind === 'wardrobe') {
      const list: HTMLButtonElement[] = [];
      for (const def of OUTFIT_CATALOG) {
        const refs = this.wardrobeOutfitCards.get(def.id);
        if (refs) {
          list.push(refs.actionBtn);
        }
      }
      if (!this.wardrobeCloseBtn.disabled) list.push(this.wardrobeCloseBtn);
      return list;
    }

    if (kind === 'depot') {
      const list: HTMLButtonElement[] = [this.depotTabUpgradesBtn, this.depotTabWardrobeBtn];
      if (this.depotActiveTab === 'upgrades') {
        if (this.depotRepairBtn.style.display !== 'none') {
          list.push(this.depotRepairBtn);
        }
        // Include ALL upgrades in catalog order (including unaffordable, locked, and maxed)
        for (const def of UPGRADE_CATALOG) {
          const refs = this.depotUpgradeCards.get(def.id);
          if (refs) {
            list.push(refs.buyBtn);
          }
        }
      } else {
        for (const def of OUTFIT_CATALOG) {
          const refs = this.depotOutfitCards.get(def.id);
          if (refs) {
            list.push(refs.actionBtn);
          }
        }
      }
      if (!this.depotCloseBtn.disabled) list.push(this.depotCloseBtn);
      if (!this.depotEndShiftBtn.disabled) list.push(this.depotEndShiftBtn);
      return list;
    }

    if (kind === 'shop') {
      const list: HTMLButtonElement[] = [];
      if (!this.shopNextShiftBtn.disabled) list.push(this.shopNextShiftBtn);
      if (this.shopNeighborhoodSectionEl.classList.contains('visible')) {
        for (const def of NEIGHBORHOOD_CATALOG) {
          const refs = this.shopNeighborhoodBtns.get(def.id);
          if (refs && !refs.btn.disabled && refs.btn.style.display !== 'none') {
            list.push(refs.btn);
          }
        }
      }
      if (!this.shopMainMenuBtn.disabled) list.push(this.shopMainMenuBtn);
      return list;
    }

    const buttons = Array.from(
      this.modalBackdropEl.querySelectorAll<HTMLButtonElement>('button'),
    );
    return buttons.filter((btn) => !btn.disabled && btn.style.display !== 'none');
  }

  private syncModalFocus(
    kind: 'pause' | 'tip' | 'depot' | 'wardrobe' | 'shop' | 'summary',
    resetToFirst: boolean,
  ): void {
    const buttons = this.getEnabledModalButtons(kind);
    if (buttons.length === 0) {
      this.clearModalFocus();
      return;
    }
    this.activeModalKind = kind;
    if (resetToFirst) {
      this.modalFocusIndex = 0;
    } else {
      this.modalFocusIndex = Math.max(0, Math.min(this.modalFocusIndex, buttons.length - 1));
    }
    this.applyModalFocus(buttons[this.modalFocusIndex], resetToFirst);
  }

  private applyModalFocus(btn: HTMLButtonElement | undefined, shouldScroll = false): void {
    const changed = this.focusedModalBtn !== (btn ?? null);
    if (this.focusedModalBtn && this.focusedModalBtn !== btn) {
      this.focusedModalBtn.classList.remove('bts-gp-focus');
    }
    this.focusedModalBtn = btn ?? null;
    if (this.focusedModalBtn) {
      this.focusedModalBtn.classList.add('bts-gp-focus');
      if ((shouldScroll || changed) && typeof this.focusedModalBtn.scrollIntoView === 'function') {
        this.focusedModalBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  private clearModalFocus(): void {
    if (this.focusedModalBtn) {
      this.focusedModalBtn.classList.remove('bts-gp-focus');
      this.focusedModalBtn = null;
    }
    this.activeModalKind = null;
    this.modalFocusIndex = 0;
  }

  private setDepotTab(tab: 'upgrades' | 'wardrobe'): void {
    if (this.depotActiveTab === tab) {
      return;
    }
    this.depotActiveTab = tab;
    this.depotTabUpgradesBtn.classList.toggle('active', tab === 'upgrades');
    this.depotTabWardrobeBtn.classList.toggle('active', tab === 'wardrobe');
    this.depotUpgradesPaneEl.classList.toggle('hidden', tab !== 'upgrades');
    this.depotWardrobePaneEl.classList.toggle('hidden', tab !== 'wardrobe');
    this.depotBodyEl.scrollTop = 0;
    if (this.depotBackdropEl.classList.contains('visible')) {
      this.syncModalFocus('depot', false);
    }
  }

  private buildOutfitCard(def: OutfitDefinition): OutfitCardRefs {
    const cardEl = document.createElement('div');
    cardEl.className = 'bts-outfit-card';

    const topEl = document.createElement('div');
    topEl.className = 'bts-outfit-top';

    const iconEl = document.createElement('div');
    iconEl.className = 'bts-outfit-icon';
    iconEl.textContent = def.icon;

    const titleWrap = document.createElement('div');
    titleWrap.className = 'bts-outfit-title-wrap';

    const nameEl = document.createElement('div');
    nameEl.className = 'bts-outfit-name';
    nameEl.textContent = def.name;

    const badgesEl = document.createElement('div');
    badgesEl.className = 'bts-outfit-badges';

    const typeBadgeEl = document.createElement('span');
    typeBadgeEl.className = def.functional
      ? 'bts-outfit-type-badge functional'
      : 'bts-outfit-type-badge cosmetic';
    typeBadgeEl.textContent = def.functional ? '★ FUNCTIONAL' : 'COSMETIC';

    const statusEl = document.createElement('span');
    statusEl.className = 'bts-outfit-status-pill';
    statusEl.textContent = def.cost > 0 ? formatMoney(def.cost) : 'OWNED';

    badgesEl.append(typeBadgeEl, statusEl);
    titleWrap.append(nameEl, badgesEl);
    topEl.append(iconEl, titleWrap);

    cardEl.appendChild(topEl);

    if (def.functional) {
      const perksEl = document.createElement('div');
      perksEl.className = 'bts-outfit-perks';
      const chips: Array<{ text: string; isCon: boolean }> = [];
      if (def.radiationImmune) chips.push({ text: '☢️ Rad Immune', isCon: false });
      if (def.swimSpeedMult > 1.01) {
        chips.push({ text: `🏊 ${def.swimSpeedMult}× Swim`, isCon: false });
      }
      if (def.iceAndSlopeGrip) chips.push({ text: '❄️ Ice & Slope Grip', isCon: false });
      if (def.speedMult > 1.01) {
        chips.push({ text: `🏃 +${Math.round((def.speedMult - 1) * 100)}% Speed`, isCon: false });
      } else if (def.speedMult < 0.99) {
        chips.push({ text: `🚶 ${Math.round(def.speedMult * 100)}% Walk`, isCon: true });
      }
      if (def.hpOffset < 0) chips.push({ text: `❤️ ${def.hpOffset} Max HP`, isCon: true });
      if (def.sprintStaminaMult > 1.05) {
        chips.push({
          text: `⚡ +${Math.round((def.sprintStaminaMult - 1) * 100)}% Sprint Use`,
          isCon: true,
        });
      }
      for (const chip of chips) {
        const chipEl = document.createElement('span');
        chipEl.className = chip.isCon
          ? 'bts-outfit-perk-chip perk-con'
          : 'bts-outfit-perk-chip';
        chipEl.textContent = chip.text;
        perksEl.appendChild(chipEl);
      }
      if (chips.length > 0) {
        cardEl.appendChild(perksEl);
      }
    }

    const descEl = document.createElement('div');
    descEl.className = 'bts-outfit-desc';
    descEl.textContent = def.description;

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'bts-outfit-action-btn is-buy';
    actionBtn.dataset.state = 'buy';
    actionBtn.addEventListener('click', () => {
      const state = actionBtn.dataset.state;
      if (state === 'equipped') {
        this.showToast(`${def.icon} ${def.name} is already equipped!`, 'info');
        return;
      }
      if (state === 'unaffordable') {
        this.showToast(`Need ${formatMoney(def.cost)} to buy ${def.name}!`, 'info');
        return;
      }
      this.callbacks.onSelectOutfit?.(def.id);
    });

    cardEl.append(descEl, actionBtn);
    return { cardEl, statusEl, actionBtn };
  }

  private syncOutfitCards(
    map: Map<OutfitId, OutfitCardRefs>,
    bankCash: number,
    ownedOutfits: OutfitId[],
    equippedOutfit: OutfitId,
  ): void {
    const ownedSet = new Set<OutfitId>(ownedOutfits);
    ownedSet.add('default');

    for (const def of OUTFIT_CATALOG) {
      const refs = map.get(def.id);
      if (!refs) continue;

      const isEquipped = equippedOutfit === def.id;
      const isOwned = ownedSet.has(def.id) || def.cost <= 0;
      const canAfford = bankCash >= def.cost;

      refs.cardEl.classList.toggle('is-equipped', isEquipped);
      refs.cardEl.classList.toggle('is-owned', isOwned && !isEquipped);

      if (isEquipped) {
        refs.statusEl.textContent = '✓ EQUIPPED';
        refs.actionBtn.disabled = false;
        refs.actionBtn.setAttribute('aria-disabled', 'true');
        refs.actionBtn.dataset.state = 'equipped';
        refs.actionBtn.className = 'bts-outfit-action-btn is-equipped';
        refs.actionBtn.textContent = '✓ EQUIPPED';
      } else if (isOwned) {
        refs.statusEl.textContent = 'OWNED';
        refs.actionBtn.disabled = false;
        refs.actionBtn.removeAttribute('aria-disabled');
        refs.actionBtn.dataset.state = 'equip';
        refs.actionBtn.className = 'bts-outfit-action-btn is-equip';
        refs.actionBtn.textContent = '🧥 EQUIP';
      } else if (canAfford) {
        refs.statusEl.textContent = formatMoney(def.cost);
        refs.actionBtn.disabled = false;
        refs.actionBtn.removeAttribute('aria-disabled');
        refs.actionBtn.dataset.state = 'buy';
        refs.actionBtn.className = 'bts-outfit-action-btn is-buy';
        refs.actionBtn.textContent = `💰 BUY ${formatMoney(def.cost)}`;
      } else {
        refs.statusEl.textContent = formatMoney(def.cost);
        refs.actionBtn.disabled = false;
        refs.actionBtn.setAttribute('aria-disabled', 'true');
        refs.actionBtn.dataset.state = 'unaffordable';
        refs.actionBtn.className = 'bts-outfit-action-btn is-unaffordable';
        refs.actionBtn.textContent = `🔒 BUY ${formatMoney(def.cost)}`;
      }
    }
  }

  private updateServoHud(state: GameHudState): void {
    const beamMode: ArmBeamMode = state.armBeamMode ?? 'none';
    const inTruck =
      !state.isOnFoot &&
      !state.isMechMode &&
      !state.drivingVehicleLabel &&
      !state.isFlyingUfo;
    const showBar = inTruck && (state.armTier >= 4 || beamMode !== 'none');
    const multiDeployed = state.armMultiDeployed !== false;
    const aiming = Boolean(state.armBeamAiming);
    const quadClimbing = Boolean(state.quadClimbing);
    const gp = Boolean(state.gamepadConnected);

    const sig = showBar
      ? `1|${state.armTier}|${beamMode}|${multiDeployed ? 1 : 0}|${aiming ? 1 : 0}|${quadClimbing ? 1 : 0}|${gp ? 1 : 0}`
      : '0';
    if (sig === this.lastServoHudSig) {
      return;
    }
    this.lastServoHudSig = sig;
    this.servoHudBarEl.classList.toggle('visible', showBar);
    if (!showBar) {
      return;
    }

    const beamKey = gp ? 'D-←' : 'T';
    const aimHint = gp ? 'Hold LT Aim • RT Fire' : 'Hold RMB/Z Aim • LMB Fire';
    if (beamMode === 'tractor') {
      this.servoBeamPillEl.className = aiming
        ? 'bts-servo-pill beam-tractor is-aiming visible'
        : 'bts-servo-pill beam-tractor visible';
      this.servoBeamPillEl.textContent = `🛸 [${beamKey}] GRAVITON TRACTOR (${aimHint})`;
    } else if (beamMode === 'laser') {
      this.servoBeamPillEl.className = aiming
        ? 'bts-servo-pill beam-laser is-aiming visible'
        : 'bts-servo-pill beam-laser visible';
      this.servoBeamPillEl.textContent = `☀️ [${beamKey}] SOLAR-LANCE MELTER (${aimHint})`;
    } else {
      this.servoBeamPillEl.className = 'bts-servo-pill beam-off visible';
      this.servoBeamPillEl.textContent = `🦾 [${beamKey}] BEAM: OFF`;
    }

    if (state.armTier >= 4) {
      const armsLabel = multiDeployed
        ? state.armTier >= 5
          ? 'ALL (QUAD)'
          : 'ALL (DUAL)'
        : 'SINGLE';
      this.servoMultiPillEl.className = multiDeployed
        ? 'bts-servo-pill multi-arms is-all visible'
        : 'bts-servo-pill multi-arms visible';
      this.servoMultiPillEl.textContent = `🦾 [B] ARMS: ${armsLabel}`;
    } else {
      this.servoMultiPillEl.className = 'bts-servo-pill multi-arms';
    }

    if (state.armTier >= 5) {
      if (quadClimbing) {
        this.servoQuadPillEl.className = 'bts-servo-pill quad-climbing visible';
        this.servoQuadPillEl.textContent = '🕷️ WALL CLIMBING!';
      } else {
        this.servoQuadPillEl.className = 'bts-servo-pill quad-jump visible';
        this.servoQuadPillEl.textContent = '🕷️ [J/RB] SPIDER JUMP';
      }
    } else {
      this.servoQuadPillEl.className = 'bts-servo-pill quad-jump';
    }
  }

  private updateRadiationVisuals(
    rawRadiationLevel: number,
    geigerActive: boolean,
    equippedOutfit?: OutfitId,
  ): void {
    const level = Math.max(0, Math.min(100, Number.isFinite(rawRadiationLevel) ? rawRadiationLevel : 0));
    const rounded = Math.round(level);
    const wearingHazmat = equippedOutfit === 'hazmat';

    // 1. Geiger / Radiation Warning Pill (Top-Center)
    const showPill = geigerActive || level >= 10;
    let pillText = '';
    let pillClass = '';
    if (showPill) {
      if (wearingHazmat) {
        pillText =
          rounded >= 10
            ? `☣️ HAZMAT SUIT ACTIVE — SHIELDED (${rounded}%)`
            : '☣️ HAZMAT SUIT ACTIVE';
        pillClass = 'mode-hazmat';
      } else {
        pillText = `☢️ RADIATION ${rounded}% — GEIGER CLICKING!`;
        pillClass = level >= 50 ? 'level-high' : 'level-warn';
      }
    }
    const pillSig = `${pillText}|${pillClass}`;
    if (pillSig !== this.lastRadiationPillSig) {
      this.lastRadiationPillSig = pillSig;
      if (pillText) {
        this.radiationPillEl.textContent = pillText;
        this.radiationPillEl.className = `bts-radiation-pill visible ${pillClass}`;
      } else {
        this.radiationPillEl.className = 'bts-radiation-pill';
      }
    }

    // 2. Full-Screen Radiation Filter (zero CPU when radiationLevel <= 1)
    if (level <= 1) {
      if (this.lastRadiationActive) {
        this.lastRadiationActive = false;
        this.radiationOverlayEl.classList.remove('active');
        this.radiationOverlayEl.style.opacity = '0';
        this.radiationOverlayEl.style.background = 'none';
        this.radiationOverlayEl.style.boxShadow = 'none';
        this.radiationOverlayEl.style.transform = 'none';
      }
      return;
    }

    if (!this.lastRadiationActive) {
      this.lastRadiationActive = true;
      this.radiationOverlayEl.classList.add('active');
    }

    const t = Math.max(0, Math.min(1, level / 100));
    const nowMs = performance.now();
    const nowSec = nowMs * 0.001;

    // Redraw 128x128 static-grain canvas at ~15fps ONLY while irradiated
    if (
      this.radiationGrainCtx &&
      this.radiationGrainImageData &&
      this.radiationGrainPixels &&
      nowMs - this.lastRadiationGrainMs >= 66
    ) {
      this.lastRadiationGrainMs = nowMs;
      const pixels = this.radiationGrainPixels;
      const len = pixels.length;
      // Fast LCG pseudo-random TV static with sickly green-amber phosphor tint + scanline bands
      let seed = ((nowMs * 2654435761) ^ (rounded * 40503)) >>> 0;
      const scanRowA = (Math.floor(nowSec * 38) & 127);
      const scanRowB = (scanRowA + 53) & 127;
      for (let i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const row = i >>> 7;
        const v = seed >>> 24;
        if (row === scanRowA || row === scanRowB) {
          // Gritty horizontal static interference streak
          const bright = Math.min(255, v + 72);
          const r = (bright * 0.78) | 0;
          const g = bright;
          const b = (bright * 0.25) | 0;
          pixels[i] = (0xff << 24) | (b << 16) | (g << 8) | r;
        } else if (v > 142) {
          const r = (v * 0.72) | 0;
          const g = Math.min(255, (v * 1.05) | 0);
          const b = (v * 0.22) | 0;
          pixels[i] = (0xff << 24) | (b << 16) | (g << 8) | r;
        } else {
          // Dark speckled grain trough
          const d = v >>> 2;
          pixels[i] = (0xff << 24) | ((d >>> 2) << 16) | ((d + 6) << 8) | (d >>> 1);
        }
      }
      this.radiationGrainCtx.putImageData(this.radiationGrainImageData, 0, 0);
    }

    const pulse = 0.5 + 0.5 * Math.sin(nowSec * (6.2 + t * 5.8));
    const grainOpacity = (0.08 + t * 0.26).toFixed(3);
    this.radiationGrainCanvas.style.opacity = grainOpacity;

    const greenAlpha = (0.14 + t * 0.34 + pulse * 0.08 * t).toFixed(3);
    const amberAlpha = (0.12 + t * 0.28 + (1 - pulse) * 0.08 * t).toFixed(3);
    const hazeSpread = Math.round(28 + t * 72 + pulse * 20);
    const jitterX = (Math.sin(nowSec * 29) * t * 2.2).toFixed(1);
    const jitterY = (Math.cos(nowSec * 23) * t * 1.6).toFixed(1);
    const ghostScale = (1.0 + t * 0.012 + pulse * 0.008 * t).toFixed(4);

    this.radiationOverlayEl.style.opacity = (0.55 + t * 0.45).toFixed(3);
    this.radiationOverlayEl.style.background = `radial-gradient(ellipse at center, rgba(163, 230, 53, 0) ${Math.round(56 - t * 18)}%, rgba(132, 204, 22, ${greenAlpha}) 84%, rgba(180, 118, 12, ${amberAlpha}) 100%)`;
    this.radiationOverlayEl.style.boxShadow = `inset 0 0 ${hazeSpread}px rgba(132, 204, 22, ${(0.22 + t * 0.42).toFixed(3)}), inset 0 0 ${Math.round(hazeSpread * 0.55)}px rgba(245, 158, 11, ${(0.18 + t * 0.34 * pulse).toFixed(3)})`;
    this.radiationOverlayEl.style.transform = `translate3d(${jitterX}px, ${jitterY}px, 0) scale(${ghostScale})`;
  }

  private updateDrunkVisuals(rawDrunkLevel: number, isVomiting: boolean): void {
    const level = Math.max(0, Number.isFinite(rawDrunkLevel) ? rawDrunkLevel : 0);
    const active = level > 0.3 || isVomiting;

    // 1. Compact Drunk Status Pill (diffed cleanly)
    let pillText = '';
    let pillClass = '';
    if (isVomiting) {
      pillText = '🤮 SPEWING!';
      pillClass = 'level-vomit';
    } else if (level > 0.3) {
      const displayLvl = Math.min(10, Math.max(1, Math.round(level)));
      if (level >= 8) {
        pillText = `🤢 HAMMERED (${displayLvl}/10)`;
        pillClass = 'level-hammered';
      } else if (level >= 4.5) {
        pillText = `🍺 DRUNK (${displayLvl}/10)`;
        pillClass = 'level-drunk';
      } else {
        pillText = `🍺 TIPSY (${displayLvl}/10)`;
        pillClass = 'level-tipsy';
      }
    }
    const pillSig = `${pillText}|${pillClass}`;
    if (pillSig !== this.lastDrunkPillSig) {
      this.lastDrunkPillSig = pillSig;
      if (pillText) {
        this.drunkPillEl.textContent = pillText;
        this.drunkPillEl.className = `bts-drunk-pill visible ${pillClass}`;
      } else {
        this.drunkPillEl.className = 'bts-drunk-pill';
      }
    }

    // 2. Full-Screen Progressive Drunk Vignette, Capped Blur & Sinusoidal Sway
    if (!active) {
      if (this.lastDrunkOverlayActive) {
        this.lastDrunkOverlayActive = false;
        this.drunkOverlayEl.classList.remove('active');
        this.drunkOverlayEl.style.opacity = '0';
        this.drunkOverlayEl.style.backdropFilter = 'none';
        this.drunkOverlayEl.style.transform = 'none';
        this.drunkOverlayEl.style.boxShadow = 'none';
      }
      return;
    }

    if (!this.lastDrunkOverlayActive) {
      this.lastDrunkOverlayActive = true;
      this.drunkOverlayEl.classList.add('active');
    }

    const intensity = Math.min(1, Math.max(isVomiting ? 0.85 : 0, (level - 0.3) / 9.7));
    const t = performance.now() * 0.001;
    const pulse = 0.5 + 0.5 * Math.sin(t * (2.4 + intensity * 2.2));
    const blurPx = (intensity * 2.2).toFixed(2);
    const swayX = (Math.sin(t * 1.55) * (3 + intensity * 11)).toFixed(1);
    const swayY = (Math.cos(t * 2.05) * (2 + intensity * 7)).toFixed(1);
    const rotDeg = (Math.sin(t * 1.35) * (0.25 + intensity * 1.65)).toFixed(2);
    const scale = (1.01 + intensity * 0.025 + pulse * 0.008 * intensity).toFixed(4);

    const edgeAlpha = (0.16 + intensity * 0.42 + pulse * 0.08).toFixed(3);
    const rimColor = isVomiting
      ? `rgba(132, 204, 22, ${edgeAlpha})`
      : level >= 7.5
        ? `rgba(180, 145, 24, ${edgeAlpha})`
        : `rgba(217, 119, 6, ${edgeAlpha})`;
    const doubleGlowAlpha = (0.12 + intensity * 0.32 * (0.65 + 0.35 * pulse)).toFixed(3);
    const glowSpread = Math.round(32 + intensity * 64 + pulse * 18);

    this.drunkOverlayEl.style.opacity = (0.35 + intensity * 0.65).toFixed(3);
    this.drunkOverlayEl.style.background = `radial-gradient(ellipse at center, rgba(255, 220, 120, 0) ${Math.round(52 - intensity * 16)}%, ${rimColor} 100%)`;
    this.drunkOverlayEl.style.backdropFilter = `blur(${blurPx}px)`;
    this.drunkOverlayEl.style.boxShadow = isVomiting
      ? `inset 0 0 ${glowSpread}px rgba(132, 204, 22, ${doubleGlowAlpha}), inset 0 0 ${Math.round(glowSpread * 0.5)}px rgba(250, 204, 21, ${doubleGlowAlpha})`
      : `inset 0 0 ${glowSpread}px rgba(245, 158, 11, ${doubleGlowAlpha}), inset 0 0 ${Math.round(glowSpread * 0.45)}px rgba(236, 72, 153, ${(Number(doubleGlowAlpha) * 0.55).toFixed(3)})`;
    this.drunkOverlayEl.style.transform = `translate3d(${swayX}px, ${swayY}px, 0) rotate(${rotDeg}deg) scale(${scale})`;
  }

  private createReceiptRow(
    label: string,
    isTotal = false,
  ): { rowEl: HTMLDivElement; valueEl: HTMLSpanElement } {
    const rowEl = document.createElement('div');
    rowEl.className = isTotal ? 'bts-receipt-row total' : 'bts-receipt-row';
    const lblEl = document.createElement('span');
    lblEl.textContent = label;
    const valueEl = document.createElement('span');
    valueEl.textContent = '$0';
    rowEl.append(lblEl, valueEl);
    return { rowEl, valueEl };
  }

  private createStatBox(label: string): { boxEl: HTMLDivElement; valueEl: HTMLDivElement } {
    const boxEl = document.createElement('div');
    boxEl.className = 'bts-stat-box';
    const valueEl = document.createElement('div');
    valueEl.className = 'bts-stat-val';
    valueEl.textContent = '0';
    const lblEl = document.createElement('div');
    lblEl.className = 'bts-stat-lbl';
    lblEl.textContent = label;
    boxEl.append(valueEl, lblEl);
    return { boxEl, valueEl };
  }
}
