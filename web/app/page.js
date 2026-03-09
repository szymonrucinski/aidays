"use client";

import { useState, useRef, useEffect, useCallback } from "react";

const VOICES = ["ryan", "vivian", "serena", "aiden", "dylan", "ono_anna", "sohee"];

// Known Whisper hallucinations — these get generated from silence/noise
const WHISPER_HALLUCINATIONS = new Set([
  "thank you", "thanks", "thank you.", "thanks.", "thank you for watching",
  "thanks for watching", "thank you for listening", "thanks for listening",
  "bye", "bye bye", "bye.", "goodbye", "goodbye.",
  "you", "you.", "the", "the.", "a", "i", "it", "so", "oh", "okay", "ok",
  "subscribe", "like and subscribe", "please subscribe",
  "silence", "blank audio", "no speech", "inaudible",
  "music", "music playing", "applause", "laughter",
  "hmm", "um", "uh", "mm", "ah", "huh",
  "yeah", "yes", "no", "yep", "nope",
  "hey", "hi", "hello",
  "right", "sure", "well",
  "one", "two", "three",
  "...", "..", ".", "",
]);

/** Check if Whisper output is real speech vs hallucination/noise */
function isRealSpeech(raw) {
  if (!raw) return false;
  // Strip tags like [BLANK_AUDIO], (music), etc.
  const stripped = raw.replace(/[\[\(].*?[\]\)]/g, "").trim();
  // Remove punctuation for comparison
  const lower = stripped.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
  if (lower.length < 4) return false;
  if (WHISPER_HALLUCINATIONS.has(lower)) return false;
  // Single repeated word (e.g. "you you you") is likely noise
  const words = lower.split(/\s+/);
  if (words.length > 0 && words.every(w => w === words[0]) && words[0].length < 5) return false;
  return true;
}

const SYSTEM_PROMPT = {
  role: "system",
  content:
    "You are a voice assistant by CSEM. Rules: NEVER repeat the question back. NEVER start with 'Great question' or any filler. Jump straight to the answer. 1-3 sentences max. No markdown, no lists, no emojis. Talk like a sharp, direct person — concise and useful. If they need more, they'll ask.",
};

// ── Simplex-ish noise (compact 2D) ──────────────────────────────────────────
function createNoise() {
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

  const grad = [[1,1],[-1,1],[1,-1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
  const F2 = 0.5 * (Math.sqrt(3) - 1);
  const G2 = (3 - Math.sqrt(3)) / 6;

  return function noise2D(x, y) {
    const s = (x + y) * F2;
    const i = Math.floor(x + s);
    const j = Math.floor(y + s);
    const tt = (i + j) * G2;
    const X0 = i - tt, Y0 = j - tt;
    const x0 = x - X0, y0 = y - Y0;
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n0 = 0, n1 = 0, n2 = 0;
    let t0 = 0.5 - x0*x0 - y0*y0;
    if (t0 > 0) { t0 *= t0; const g = grad[perm[ii + perm[jj]] % 8]; n0 = t0 * t0 * (g[0]*x0 + g[1]*y0); }
    let t1 = 0.5 - x1*x1 - y1*y1;
    if (t1 > 0) { t1 *= t1; const g = grad[perm[ii+i1 + perm[jj+j1]] % 8]; n1 = t1 * t1 * (g[0]*x1 + g[1]*y1); }
    let t2 = 0.5 - x2*x2 - y2*y2;
    if (t2 > 0) { t2 *= t2; const g = grad[perm[ii+1 + perm[jj+1]] % 8]; n2 = t2 * t2 * (g[0]*x2 + g[1]*y2); }
    return 70 * (n0 + n1 + n2);
  };
}

// ── 3D Liquid Orb Component ─────────────────────────────────────────────────
function LiquidOrb({ status, audioLevel, dark }) {
  const canvasRef = useRef(null);
  const noiseRef = useRef(null);
  const frameRef = useRef(null);
  const timeRef = useRef(0);
  const smoothLevelRef = useRef(0);

  useEffect(() => {
    noiseRef.current = createNoise();
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const size = 280;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + "px";
    canvas.style.height = size + "px";
    ctx.scale(dpr, dpr);

    const cx = size / 2;
    const cy = size / 2;
    const baseRadius = size * 0.32;
    const noise = noiseRef.current;

    const draw = () => {
      const dt = 1 / 60;
      timeRef.current += dt;
      const time = timeRef.current;

      // Smooth the audio level
      const targetLevel = audioLevel;
      smoothLevelRef.current += (targetLevel - smoothLevelRef.current) * 0.12;
      const level = smoothLevelRef.current;

      ctx.clearRect(0, 0, size, size);

      // State-dependent parameters
      let speed = 0.4;
      let deformAmount = 12;
      let hue1, hue2, sat, lightBase;
      const isRecording = status === "Listening...";
      const isThinking = status === "Thinking..." || status === "Transcribing...";
      const isSpeaking = status === "Speaking...";

      if (isRecording) {
        speed = 0.8 + level * 1.5;
        deformAmount = 15 + level * 40;
        hue1 = 0; hue2 = 20; sat = 80; lightBase = 55;
      } else if (isThinking) {
        speed = 0.6;
        deformAmount = 18 + Math.sin(time * 3) * 8;
        hue1 = 270; hue2 = 300; sat = 70; lightBase = 50;
      } else if (isSpeaking) {
        speed = 0.5 + level * 1.0;
        deformAmount = 14 + level * 30;
        hue1 = 150; hue2 = 190; sat = 65; lightBase = 48;
      } else {
        speed = 0.3;
        deformAmount = 8 + Math.sin(time * 0.5) * 3;
        hue1 = 210; hue2 = 240; sat = 50; lightBase = dark ? 45 : 55;
      }

      // Draw multiple layered blobs for depth
      const layers = [
        { scale: 1.05, alpha: 0.08, noiseScale: 1.2, timeOffset: 10 },
        { scale: 1.0, alpha: 0.15, noiseScale: 1.5, timeOffset: 20 },
        { scale: 0.95, alpha: 1.0, noiseScale: 1.8, timeOffset: 0 },
      ];

      for (const layer of layers) {
        const points = [];
        const segments = 120;

        for (let i = 0; i <= segments; i++) {
          const angle = (i / segments) * Math.PI * 2;
          const nx = Math.cos(angle) * layer.noiseScale;
          const ny = Math.sin(angle) * layer.noiseScale;
          const n = noise(nx + time * speed + layer.timeOffset, ny + time * speed * 0.7 + layer.timeOffset);
          const r = baseRadius * layer.scale + n * deformAmount;
          points.push({
            x: cx + Math.cos(angle) * r,
            y: cy + Math.sin(angle) * r,
          });
        }

        // Draw the blob shape
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length - 1; i++) {
          const xc = (points[i].x + points[i + 1].x) / 2;
          const yc = (points[i].y + points[i + 1].y) / 2;
          ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
        }
        ctx.closePath();

        if (layer.alpha < 1) {
          // Glow layers
          ctx.fillStyle = `hsla(${hue1}, ${sat}%, ${lightBase + 15}%, ${layer.alpha})`;
          ctx.fill();
        } else {
          // Main body - 3D gradient
          const grad = ctx.createRadialGradient(
            cx - baseRadius * 0.3, cy - baseRadius * 0.3, baseRadius * 0.1,
            cx, cy, baseRadius * 1.2
          );
          grad.addColorStop(0, `hsla(${hue2}, ${sat + 15}%, ${lightBase + 25}%, 0.95)`);
          grad.addColorStop(0.4, `hsla(${(hue1 + hue2) / 2}, ${sat + 5}%, ${lightBase + 10}%, 0.9)`);
          grad.addColorStop(0.7, `hsla(${hue1}, ${sat}%, ${lightBase}%, 0.85)`);
          grad.addColorStop(1, `hsla(${hue1}, ${sat + 10}%, ${lightBase - 15}%, 0.8)`);
          ctx.fillStyle = grad;
          ctx.fill();

          // Specular highlight
          const specGrad = ctx.createRadialGradient(
            cx - baseRadius * 0.25, cy - baseRadius * 0.3, 0,
            cx - baseRadius * 0.25, cy - baseRadius * 0.3, baseRadius * 0.6
          );
          specGrad.addColorStop(0, "rgba(255,255,255,0.35)");
          specGrad.addColorStop(0.5, "rgba(255,255,255,0.08)");
          specGrad.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = specGrad;
          ctx.fill();

          // Inner refraction caustic
          const causticGrad = ctx.createRadialGradient(
            cx + baseRadius * 0.15, cy + baseRadius * 0.2, 0,
            cx + baseRadius * 0.15, cy + baseRadius * 0.2, baseRadius * 0.5
          );
          causticGrad.addColorStop(0, `hsla(${hue2}, 80%, 70%, 0.15)`);
          causticGrad.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = causticGrad;
          ctx.fill();

          // Rim light
          ctx.strokeStyle = `hsla(${hue2}, ${sat + 20}%, ${lightBase + 30}%, 0.15)`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      // Floating particles inside the orb
      for (let i = 0; i < 8; i++) {
        const pAngle = time * 0.3 * (i % 2 === 0 ? 1 : -1) + i * 0.785;
        const pDist = baseRadius * (0.2 + 0.3 * Math.sin(time * 0.5 + i * 1.2));
        const px = cx + Math.cos(pAngle) * pDist;
        const py = cy + Math.sin(pAngle) * pDist;
        const pSize = 1.5 + Math.sin(time + i) * 0.8;
        const pAlpha = 0.2 + 0.15 * Math.sin(time * 2 + i);
        ctx.beginPath();
        ctx.arc(px, py, pSize, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${hue2}, 80%, 80%, ${pAlpha})`;
        ctx.fill();
      }

      frameRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); };
  }, [status, dark]); // eslint-disable-line -- audioLevel read from ref

  // Update audio level via ref so we don't re-trigger the effect
  useEffect(() => {
    // audioLevel changes frequently; the draw loop reads smoothLevelRef
  }, [audioLevel]);

  // We need the draw loop to read audioLevel, so store it
  const audioLevelRef = useRef(audioLevel);
  audioLevelRef.current = audioLevel;

  // Patch: the draw closure captures audioLevel at mount. Fix by using a ref.
  // Actually we already read from the `audioLevel` prop in the draw closure via
  // the dependency on `status`. Let's restructure slightly — store audioLevel in a ref.
  // The effect already re-runs on status change. For audioLevel we just need the ref.
  // Let me fix the draw to read from the ref.

  // Re-mount approach: the canvas effect depends on [status, dark].
  // audioLevel is read as a prop snapshot in the closure. That's stale.
  // Fix: read from a ref inside draw.

  return (
    <canvas
      ref={(el) => {
        canvasRef.current = el;
        // Store audioLevel in a property the draw loop can read
        if (el) el._audioLevel = audioLevel;
      }}
      style={{ display: "block" }}
    />
  );
}

// Wrapper that properly feeds audio level to orb via ref
function OrbWrapper({ status, audioLevel, dark }) {
  const canvasRef = useRef(null);
  const noiseRef = useRef(null);
  const frameRef = useRef(null);
  const timeRef = useRef(0);
  const smoothLevelRef = useRef(0);
  const audioLevelRef = useRef(0);
  const statusRef = useRef(status);
  const darkRef = useRef(dark);

  audioLevelRef.current = audioLevel;
  statusRef.current = status;
  darkRef.current = dark;

  useEffect(() => {
    noiseRef.current = createNoise();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const size = 280;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + "px";
    canvas.style.height = size + "px";
    ctx.scale(dpr, dpr);

    const cx = size / 2;
    const cy = size / 2;
    const baseRadius = size * 0.32;
    const noise = noiseRef.current;

    const draw = () => {
      const dt = 1 / 60;
      timeRef.current += dt;
      const time = timeRef.current;
      const st = statusRef.current;
      const dk = darkRef.current;

      smoothLevelRef.current += (audioLevelRef.current - smoothLevelRef.current) * 0.12;
      const level = smoothLevelRef.current;

      ctx.clearRect(0, 0, size, size);

      let speed = 0.4;
      let deformAmount = 12;
      let hue1, hue2, sat, lightBase;
      const isRecording = st === "Listening...";
      const isThinking = st === "Thinking..." || st === "Transcribing..." || st === "Verifying...";
      const isSpeaking = st === "Speaking...";
      const isInterrupted = st === "Interrupted";

      if (isInterrupted) {
        speed = 1.5;
        deformAmount = 25 + Math.sin(time * 8) * 15;
        hue1 = 0; hue2 = 10; sat = 90; lightBase = 45;
      } else if (isRecording) {
        speed = 0.8 + level * 1.5;
        deformAmount = 15 + level * 40;
        hue1 = 0; hue2 = 20; sat = 80; lightBase = 55;
      } else if (isThinking) {
        speed = 0.6;
        deformAmount = 18 + Math.sin(time * 3) * 8;
        hue1 = 270; hue2 = 300; sat = 70; lightBase = 50;
      } else if (isSpeaking) {
        speed = 0.5 + level * 1.0;
        deformAmount = 14 + level * 30;
        hue1 = 150; hue2 = 190; sat = 65; lightBase = 48;
      } else {
        speed = 0.3;
        deformAmount = 8 + Math.sin(time * 0.5) * 3;
        hue1 = 210; hue2 = 240; sat = 50; lightBase = dk ? 45 : 55;
      }

      const layers = [
        { scale: 1.08, alpha: 0.06, noiseScale: 1.1, timeOffset: 10 },
        { scale: 1.03, alpha: 0.12, noiseScale: 1.4, timeOffset: 20 },
        { scale: 1.0, alpha: 1.0, noiseScale: 1.8, timeOffset: 0 },
      ];

      for (const layer of layers) {
        const points = [];
        const segments = 128;

        for (let i = 0; i <= segments; i++) {
          const angle = (i / segments) * Math.PI * 2;
          const nx = Math.cos(angle) * layer.noiseScale;
          const ny = Math.sin(angle) * layer.noiseScale;
          const n = noise(nx + time * speed + layer.timeOffset, ny + time * speed * 0.7 + layer.timeOffset);
          const r = baseRadius * layer.scale + n * deformAmount;
          points.push({
            x: cx + Math.cos(angle) * r,
            y: cy + Math.sin(angle) * r,
          });
        }

        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length - 1; i++) {
          const xc = (points[i].x + points[i + 1].x) / 2;
          const yc = (points[i].y + points[i + 1].y) / 2;
          ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
        }
        ctx.closePath();

        if (layer.alpha < 1) {
          ctx.fillStyle = `hsla(${hue1}, ${sat}%, ${lightBase + 15}%, ${layer.alpha})`;
          ctx.fill();
        } else {
          const grad = ctx.createRadialGradient(
            cx - baseRadius * 0.3, cy - baseRadius * 0.3, baseRadius * 0.1,
            cx, cy, baseRadius * 1.2
          );
          grad.addColorStop(0, `hsla(${hue2}, ${sat + 15}%, ${lightBase + 25}%, 0.95)`);
          grad.addColorStop(0.4, `hsla(${(hue1 + hue2) / 2}, ${sat + 5}%, ${lightBase + 10}%, 0.9)`);
          grad.addColorStop(0.7, `hsla(${hue1}, ${sat}%, ${lightBase}%, 0.85)`);
          grad.addColorStop(1, `hsla(${hue1}, ${sat + 10}%, ${lightBase - 15}%, 0.8)`);
          ctx.fillStyle = grad;
          ctx.fill();

          // Specular highlight
          const specGrad = ctx.createRadialGradient(
            cx - baseRadius * 0.25, cy - baseRadius * 0.3, 0,
            cx - baseRadius * 0.25, cy - baseRadius * 0.3, baseRadius * 0.6
          );
          specGrad.addColorStop(0, "rgba(255,255,255,0.35)");
          specGrad.addColorStop(0.5, "rgba(255,255,255,0.08)");
          specGrad.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = specGrad;
          ctx.fill();

          // Inner caustic
          const causticGrad = ctx.createRadialGradient(
            cx + baseRadius * 0.15, cy + baseRadius * 0.2, 0,
            cx + baseRadius * 0.15, cy + baseRadius * 0.2, baseRadius * 0.5
          );
          causticGrad.addColorStop(0, `hsla(${hue2}, 80%, 70%, 0.15)`);
          causticGrad.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = causticGrad;
          ctx.fill();

          // Rim light
          ctx.strokeStyle = `hsla(${hue2}, ${sat + 20}%, ${lightBase + 30}%, 0.12)`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }

      // Floating particles
      for (let i = 0; i < 8; i++) {
        const pAngle = time * 0.3 * (i % 2 === 0 ? 1 : -1) + i * 0.785;
        const pDist = baseRadius * (0.2 + 0.3 * Math.sin(time * 0.5 + i * 1.2));
        const px = cx + Math.cos(pAngle) * pDist;
        const py = cy + Math.sin(pAngle) * pDist;
        const pSize = 1.5 + Math.sin(time + i) * 0.8;
        const pAlpha = 0.2 + 0.15 * Math.sin(time * 2 + i);
        ctx.beginPath();
        ctx.arc(px, py, pSize, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${hue2}, 80%, 80%, ${pAlpha})`;
        ctx.fill();
      }

      frameRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => { if (frameRef.current) cancelAnimationFrame(frameRef.current); };
  }, []); // runs once, reads everything from refs

  return <canvas ref={canvasRef} style={{ display: "block" }} />;
}

// ── Theme tokens ────────────────────────────────────────────────────────────
const themes = {
  light: {
    bg: "#F2F1F6",
    text: "#1C1C1E",
    textSecondary: "rgba(60,60,67,0.6)",
    textTertiary: "rgba(60,60,67,0.35)",
    surface: "rgba(242,241,246,0.72)",
    separator: "rgba(60,60,67,0.06)",
    inputBg: "rgba(120,120,128,0.06)",
    inputBorder: "rgba(60,60,67,0.08)",
    btnBg: "rgba(120,120,128,0.08)",
    btnText: "rgba(60,60,67,0.5)",
    accentBg: "rgba(90,130,180,0.12)",
    accentText: "rgba(70,110,160,0.9)",
    userBubble: "rgba(90,130,180,0.85)",
    aiBubble: "rgba(255,255,255,0.85)",
    aiBubbleShadow: "0 0.5px 1px rgba(0,0,0,0.04), 0 1px 3px rgba(0,0,0,0.03)",
    micBg: "rgba(90,130,180,0.1)",
    micColor: "rgba(70,110,160,0.8)",
    sendBg: "rgba(90,130,180,0.85)",
    placeholder: "rgba(60,60,67,0.3)",
    focusBorder: "rgba(90,130,180,0.5)",
    focusBg: "rgba(255,255,255,0.95)",
    divider: "rgba(60,60,67,0.12)",
    logoText: "#1C1C1E",
    ttsBg: "rgba(48,209,88,0.12)",
    ttsText: "rgba(40,180,75,0.9)",
    toggleIcon: "rgba(60,60,67,0.4)",
    selection: "rgba(90,130,180,0.3)",
    chatBg: "rgba(0,0,0,0.02)",
  },
  dark: {
    bg: "#0D0D0F",
    text: "#F5F5F7",
    textSecondary: "rgba(235,235,245,0.6)",
    textTertiary: "rgba(235,235,245,0.3)",
    surface: "rgba(18,18,20,0.8)",
    separator: "rgba(255,255,255,0.04)",
    inputBg: "rgba(255,255,255,0.04)",
    inputBorder: "rgba(255,255,255,0.06)",
    btnBg: "rgba(255,255,255,0.05)",
    btnText: "rgba(235,235,245,0.4)",
    accentBg: "rgba(100,140,190,0.12)",
    accentText: "rgba(130,170,220,0.9)",
    userBubble: "rgba(80,120,170,0.55)",
    aiBubble: "rgba(30,30,34,0.85)",
    aiBubbleShadow: "0 0.5px 1px rgba(0,0,0,0.2), 0 1px 4px rgba(0,0,0,0.15)",
    micBg: "rgba(100,140,190,0.1)",
    micColor: "rgba(130,170,220,0.85)",
    sendBg: "rgba(80,120,170,0.6)",
    placeholder: "rgba(235,235,245,0.15)",
    focusBorder: "rgba(100,150,210,0.4)",
    focusBg: "rgba(30,30,34,0.95)",
    divider: "rgba(255,255,255,0.06)",
    logoText: "#F5F5F7",
    ttsBg: "rgba(48,209,88,0.12)",
    ttsText: "rgba(60,210,100,0.9)",
    toggleIcon: "rgba(235,235,245,0.4)",
    selection: "rgba(100,150,210,0.35)",
    chatBg: "rgba(255,255,255,0.015)",
  },
};

// ── Main Component ──────────────────────────────────────────────────────────
export default function Home() {
  const [messages, setMessages] = useState([]);
  const [status, setStatus] = useState("Ready");
  const [recording, setRecording] = useState(false);
  const [voice, setVoice] = useState("ryan");
  const [textInput, setTextInput] = useState("");
  const [audioLevel, setAudioLevel] = useState(0);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [dark, setDark] = useState(true);
  const [handsFree, setHandsFree] = useState(true);
  const [sensitivity, setSensitivity] = useState(50); // 0-100 slider
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0); // 0.7-1.5
  const [showSettings, setShowSettings] = useState(false);

  const t = themes[dark ? "dark" : "light"];

  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const chatEndRef = useRef(null);
  const analyserRef = useRef(null);
  const animFrameRef = useRef(null);

  // Interrupt support
  const abortRef = useRef(null);
  const audioCtxRef = useRef(null);
  const ttsIntervalRef = useRef(null);
  const isSpeakingRef = useRef(false);

  // VAD (Voice Activity Detection) refs
  const vadStreamRef = useRef(null);       // persistent mic stream
  const vadAudioCtxRef = useRef(null);     // persistent AudioContext for mic
  const vadAnalyserRef = useRef(null);     // AnalyserNode for VAD
  const vadFrameRef = useRef(null);        // rAF id for VAD loop
  const isSpeechActiveRef = useRef(false); // user is currently speaking
  const silenceStartRef = useRef(0);       // timestamp when silence started
  const pipelineRunningRef = useRef(false);// true while pipeline is processing
  const handsFreeRef = useRef(false);      // mirror of handsFree state for callbacks
  const resumeListenRef = useRef(false);   // flag: resume VAD listening after AI done

  // VAD tuning — derived from sensitivity slider (0=least sensitive, 100=most sensitive)
  // At sens=0: thresholds are high (hard to trigger). At sens=100: thresholds are low (easy to trigger).
  const sens = sensitivity / 100; // 0..1
  const VAD_SPEECH_THRESHOLD = 0.20 - sens * 0.15;   // 0.20 → 0.05
  const VAD_SILENCE_THRESHOLD = 0.08 - sens * 0.05;  // 0.08 → 0.03
  const VAD_SILENCE_DURATION = 2000 - sens * 1000;    // 2000ms → 1000ms
  const VAD_MIN_SPEECH_DURATION = 600 - sens * 300;   // 600ms → 300ms
  const BARGEIN_THRESHOLD = 0.12 - sens * 0.06;        // 0.12 → 0.06
  const BARGEIN_SUSTAIN_MS = 250 - sens * 150;         // 250ms → 100ms
  const speechStartTimeRef = useRef(0);
  const bargeInStartRef = useRef(0);
  const bargeInPendingRef = useRef(false);    // true while recording barge-in audio (TTS still plays)
  const bargeInRecorderRef = useRef(null);    // separate MediaRecorder for barge-in capture
  const bargeInChunksRef = useRef([]);
  const bargeInSilenceRef = useRef(0);

  // Store VAD params in refs so the animation-frame loop always reads current values
  const vadParamsRef = useRef({});
  vadParamsRef.current = {
    VAD_SPEECH_THRESHOLD, VAD_SILENCE_THRESHOLD, VAD_SILENCE_DURATION,
    VAD_MIN_SPEECH_DURATION, BARGEIN_THRESHOLD, BARGEIN_SUSTAIN_MS,
  };

  handsFreeRef.current = handsFree;

  const stopSpeaking = useCallback((showInterrupt = true) => {
    const wasActive = pipelineRunningRef.current || isSpeakingRef.current;
    if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
    if (ttsIntervalRef.current) { clearInterval(ttsIntervalRef.current); ttsIntervalRef.current = null; }
    isSpeakingRef.current = false;
    pipelineRunningRef.current = false;
    setAudioLevel(0);
    if (wasActive && showInterrupt) {
      setStatus("Interrupted");
      setTimeout(() => setStatus("Ready"), 600);
    } else {
      setStatus("Ready");
    }
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Audio level monitoring for orb (push-to-talk mode)
  useEffect(() => {
    if (handsFree) return; // VAD handles its own level monitoring
    if (!recording) {
      setAudioLevel(0);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      return;
    }
    const update = () => {
      if (analyserRef.current) {
        const data = new Uint8Array(analyserRef.current.frequencyBinCount);
        analyserRef.current.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        setAudioLevel(sum / (data.length * 255));
      }
      animFrameRef.current = requestAnimationFrame(update);
    };
    update();
    return () => { if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current); };
  }, [recording, handsFree]);

  // ── Push-to-talk recording (legacy, used when handsFree is off) ──
  const startRecording = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("Mic error");
      alert("Microphone access requires HTTPS. Please access this page via https://");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      analyserRef.current = analyser;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";
      const mr = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (e) => chunksRef.current.push(e.data);
      mr.start();
      mediaRecorderRef.current = mr;
      setRecording(true);
      setStatus("Listening...");
    } catch (e) {
      setStatus("Mic error");
      alert("Microphone access denied: " + e.message);
    }
  }, []);

  const stopRecording = useCallback(() => {
    return new Promise((resolve) => {
      const mr = mediaRecorderRef.current;
      if (!mr) return resolve(null);
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        mr.stream.getTracks().forEach((t) => t.stop());
        analyserRef.current = null;
        resolve(blob);
      };
      mr.stop();
      setRecording(false);
    });
  }, []);

  // ── VAD: start/stop MediaRecorder on the persistent stream ──
  const vadStartCapture = useCallback(() => {
    if (!vadStreamRef.current || mediaRecorderRef.current) return;
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : MediaRecorder.isTypeSupported("audio/mp4")
      ? "audio/mp4"
      : "";
    const mr = mimeType
      ? new MediaRecorder(vadStreamRef.current, { mimeType })
      : new MediaRecorder(vadStreamRef.current);
    chunksRef.current = [];
    mr.ondataavailable = (e) => chunksRef.current.push(e.data);
    mr.start();
    mediaRecorderRef.current = mr;
    isSpeechActiveRef.current = true;
    speechStartTimeRef.current = Date.now();
    setRecording(true);
    setStatus("Listening...");
  }, []);

  const vadStopCapture = useCallback(() => {
    return new Promise((resolve) => {
      const mr = mediaRecorderRef.current;
      if (!mr || mr.state === "inactive") { mediaRecorderRef.current = null; return resolve(null); }
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        mediaRecorderRef.current = null;
        resolve(blob);
      };
      mr.stop();
      isSpeechActiveRef.current = false;
      setRecording(false);
    });
  }, []);

  // ── VAD: persistent mic stream + voice activity detection loop ──
  // We need a ref to runPipeline for the VAD effect, declared here and assigned after
  const runPipelineRef = useRef(null);

  useEffect(() => {
    if (!handsFree) {
      // Tear down VAD when disabled
      if (vadFrameRef.current) { cancelAnimationFrame(vadFrameRef.current); vadFrameRef.current = null; }
      if (vadStreamRef.current) {
        vadStreamRef.current.getTracks().forEach((t) => t.stop());
        vadStreamRef.current = null;
      }
      if (vadAudioCtxRef.current) {
        try { vadAudioCtxRef.current.close(); } catch {}
        vadAudioCtxRef.current = null;
      }
      vadAnalyserRef.current = null;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
        mediaRecorderRef.current = null;
      }
      isSpeechActiveRef.current = false;
      setRecording(false);
      setStatus("Ready");
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        vadStreamRef.current = stream;

        const ctx = new AudioContext();
        vadAudioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        vadAnalyserRef.current = analyser;

        setStatus("Ready");

        const vadLoop = () => {
          if (cancelled) return;
          const vp = vadParamsRef.current; // read current slider-driven params

          const data = new Uint8Array(analyser.frequencyBinCount);
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const level = sum / (data.length * 255);

          // Only show mic level when not playing TTS
          if (!isSpeakingRef.current) {
            setAudioLevel(level);
          }

          // Barge-in: record audio while TTS plays, verify with Whisper before interrupting
          if (pipelineRunningRef.current) {
            if (!bargeInPendingRef.current) {
              // Not yet recording barge-in — detect sustained loud audio to start
              if (level > vp.BARGEIN_THRESHOLD) {
                if (bargeInStartRef.current === 0) {
                  bargeInStartRef.current = Date.now();
                } else if (Date.now() - bargeInStartRef.current > vp.BARGEIN_SUSTAIN_MS) {
                  // Start recording barge-in audio (TTS keeps playing)
                  bargeInStartRef.current = 0;
                  bargeInPendingRef.current = true;
                  bargeInSilenceRef.current = 0;
                  bargeInChunksRef.current = [];
                  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
                    ? "audio/webm;codecs=opus"
                    : MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
                  const mr = mimeType
                    ? new MediaRecorder(vadStreamRef.current, { mimeType })
                    : new MediaRecorder(vadStreamRef.current);
                  mr.ondataavailable = (e) => bargeInChunksRef.current.push(e.data);
                  mr.start();
                  bargeInRecorderRef.current = mr;
                }
              } else {
                bargeInStartRef.current = 0;
              }
            } else {
              // Currently recording barge-in — wait for silence then verify with Whisper
              if (level < vp.VAD_SILENCE_THRESHOLD) {
                if (bargeInSilenceRef.current === 0) {
                  bargeInSilenceRef.current = Date.now();
                } else if (Date.now() - bargeInSilenceRef.current > 800) {
                  // Silence after barge-in speech — stop recording and verify
                  bargeInSilenceRef.current = 0;
                  bargeInPendingRef.current = false;
                  const mr = bargeInRecorderRef.current;
                  if (mr && mr.state !== "inactive") {
                    mr.onstop = async () => {
                      const blob = new Blob(bargeInChunksRef.current, { type: "audio/webm" });
                      bargeInRecorderRef.current = null;
                      bargeInChunksRef.current = [];
                      // Verify with Whisper — only interrupt if real speech detected
                      try {
                        const fd = new FormData();
                        fd.append("file", blob, "audio.webm");
                        const res = await fetch("/api/stt", { method: "POST", body: fd });
                        const data = await res.json();
                        const raw = data.text?.trim() || "";
                        if (isRealSpeech(raw)) {
                          // Real speech confirmed — interrupt and run pipeline with this text
                          if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; }
                          if (audioCtxRef.current) {
                            try { audioCtxRef.current.close(); } catch {}
                            audioCtxRef.current = null;
                          }
                          if (ttsIntervalRef.current) { clearInterval(ttsIntervalRef.current); ttsIntervalRef.current = null; }
                          isSpeakingRef.current = false;
                          pipelineRunningRef.current = false;
                          setAudioLevel(0);
                          setStatus("Interrupted");
                          // Brief red flash, then run pipeline with the verified text
                          setTimeout(() => {
                            if (runPipelineRef.current) runPipelineRef.current(raw);
                          }, 400);
                        }
                        // else: noise — discard, TTS continues
                      } catch {
                        // STT failed — ignore, TTS continues
                      }
                    };
                    mr.stop();
                  }
                }
              } else {
                bargeInSilenceRef.current = 0;
              }
            }
          } else {
            // Pipeline not running — reset barge-in state
            if (bargeInPendingRef.current) {
              bargeInPendingRef.current = false;
              if (bargeInRecorderRef.current && bargeInRecorderRef.current.state !== "inactive") {
                bargeInRecorderRef.current.stop();
              }
              bargeInRecorderRef.current = null;
            }
          }

          if (!pipelineRunningRef.current) {
            if (!isSpeechActiveRef.current) {
              if (level > vp.VAD_SPEECH_THRESHOLD) {
                vadStartCapture();
                silenceStartRef.current = 0;
              }
            } else {
              if (level < vp.VAD_SILENCE_THRESHOLD) {
                if (silenceStartRef.current === 0) {
                  silenceStartRef.current = Date.now();
                } else if (Date.now() - silenceStartRef.current > vp.VAD_SILENCE_DURATION) {
                  const speechDuration = Date.now() - speechStartTimeRef.current;
                  if (speechDuration < vp.VAD_MIN_SPEECH_DURATION) {
                    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
                      mediaRecorderRef.current.stop();
                    }
                    mediaRecorderRef.current = null;
                    isSpeechActiveRef.current = false;
                    silenceStartRef.current = 0;
                    setRecording(false);
                    setStatus("Ready");
                  } else {
                    silenceStartRef.current = 0;
                    pipelineRunningRef.current = true;
                    setStatus("Verifying...");
                    vadStopCapture().then(async (blob) => {
                      if (!blob || blob.size === 0) {
                        pipelineRunningRef.current = false;
                        setStatus("Ready");
                        return;
                      }
                      // Verify with Whisper before starting pipeline
                      try {
                        const fd = new FormData();
                        fd.append("file", blob, "audio.webm");
                        const res = await fetch("/api/stt", { method: "POST", body: fd });
                        const data = await res.json();
                        const raw = data.text?.trim() || "";
                        if (isRealSpeech(raw) && runPipelineRef.current) {
                          // Real speech — run pipeline with the transcribed text directly
                          runPipelineRef.current(raw);
                        } else {
                          // Noise — discard
                          pipelineRunningRef.current = false;
                          setStatus("Ready");
                        }
                      } catch {
                        pipelineRunningRef.current = false;
                        setStatus("Ready");
                      }
                    });
                  }
                }
              } else {
                // Still speaking, reset silence timer
                silenceStartRef.current = 0;
              }
            }
          }

          vadFrameRef.current = requestAnimationFrame(vadLoop);
        };

        vadLoop();
      } catch (e) {
        if (!cancelled) {
          setStatus("Mic error");
          setHandsFree(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (vadFrameRef.current) { cancelAnimationFrame(vadFrameRef.current); vadFrameRef.current = null; }
    };
  }, [handsFree, vadStartCapture, vadStopCapture]);

  // (speakSentence removed — TTS is now a single call per response, server handles chunking)

  const runPipeline = useCallback(
    async (inputText = null, audioBlob = null) => {
      stopSpeaking(false); // internal reset, no red flash
      pipelineRunningRef.current = true;

      const controller = new AbortController();
      abortRef.current = controller;
      const signal = controller.signal;

      let userText = inputText;

      if (audioBlob && !userText) {
        setStatus("Transcribing...");
        const fd = new FormData();
        fd.append("file", audioBlob, "audio.webm");
        try {
          const res = await fetch("/api/stt", { method: "POST", body: fd, signal });
          const data = await res.json();
          userText = data.text?.trim();
        } catch (e) {
          if (e.name === "AbortError") return;
          pipelineRunningRef.current = false;
          setStatus("Transcription error");
          return;
        }
      }

      if (!userText) { pipelineRunningRef.current = false; setStatus("Ready"); return; }

      const userMsg = { role: "user", content: userText, ts: Date.now() };
      const newMessages = [...messages, userMsg];
      setMessages(newMessages);

      setStatus("Thinking...");
      const llmMessages = [
        SYSTEM_PROMPT,
        ...newMessages.map((m) => ({ role: m.role, content: m.content })),
      ];

      let fullReply = "";
      let isThinkingPhase = true;

      try {
        const res = await fetch("/api/llm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: llmMessages }),
          signal,
        });

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamDone = false;

        while (!streamDone) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const payload = line.slice(6).trim();
            if (payload === "[DONE]") { streamDone = true; break; }
            try {
              const chunk = JSON.parse(payload);
              const delta = chunk.choices?.[0]?.delta;
              if (!delta) continue;

              if (delta.reasoning_content) {
                if (isThinkingPhase) {
                  setMessages([...newMessages, { role: "assistant", content: "Thinking...", thinking: true, ts: Date.now() }]);
                }
                continue;
              }

              if (delta.content) {
                isThinkingPhase = false;
                fullReply += delta.content;
                setMessages([...newMessages, { role: "assistant", content: fullReply, ts: Date.now() }]);
              }
            } catch {}
          }
        }
      } catch (e) {
        if (e.name === "AbortError") { pipelineRunningRef.current = false; return; }
        fullReply = fullReply || "Connection error. Are the services running?";
      }

      let cleanReply = fullReply.trim();
      const assistantMsg = { role: "assistant", content: cleanReply, ts: Date.now() };
      setMessages([...newMessages, assistantMsg]);

      // Single TTS call for the full response (server splits long text internally)
      if (autoSpeak && cleanReply && !signal.aborted) {
        setStatus("Speaking...");
        isSpeakingRef.current = true;
        try {
          const ttsRes = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: cleanReply, voice }),
            signal,
          });

          const audioCtx = new AudioContext({ sampleRate: 24000 });
          audioCtxRef.current = audioCtx;

          const ttsAnalyser = audioCtx.createAnalyser();
          ttsAnalyser.fftSize = 256;
          ttsAnalyser.connect(audioCtx.destination);

          ttsIntervalRef.current = setInterval(() => {
            if (!audioCtxRef.current) return;
            const data = new Uint8Array(ttsAnalyser.frequencyBinCount);
            ttsAnalyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) sum += data[i];
            setAudioLevel(sum / (data.length * 255));
          }, 50);

          const reader = ttsRes.body.getReader();
          let pcmBuffer = new Uint8Array(0);
          let scheduledTime = audioCtx.currentTime;
          let headerSkipped = false;
          const WAV_HEADER_SIZE = 44;

          const TTS_PLAYBACK_RATE = playbackSpeed;

          const scheduleChunk = (pcm16Data) => {
            const samples = new Int16Array(pcm16Data.buffer, pcm16Data.byteOffset, pcm16Data.byteLength / 2);
            const float32 = new Float32Array(samples.length);
            for (let i = 0; i < samples.length; i++) float32[i] = samples[i] / 32768;
            const buf = audioCtx.createBuffer(1, float32.length, 24000);
            buf.getChannelData(0).set(float32);
            const src = audioCtx.createBufferSource();
            src.buffer = buf;
            src.playbackRate.value = TTS_PLAYBACK_RATE;
            src.connect(ttsAnalyser);
            const startAt = Math.max(scheduledTime, audioCtx.currentTime);
            src.start(startAt);
            scheduledTime = startAt + buf.duration / TTS_PLAYBACK_RATE;
            return src;
          };

          let lastSource = null;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const merged = new Uint8Array(pcmBuffer.length + value.length);
            merged.set(pcmBuffer);
            merged.set(value, pcmBuffer.length);
            pcmBuffer = merged;

            if (!headerSkipped && pcmBuffer.length >= WAV_HEADER_SIZE) {
              pcmBuffer = pcmBuffer.slice(WAV_HEADER_SIZE);
              headerSkipped = true;
            }

            if (headerSkipped && pcmBuffer.length >= 4800) {
              const usable = pcmBuffer.length - (pcmBuffer.length % 2);
              if (usable > 0) {
                lastSource = scheduleChunk(pcmBuffer.slice(0, usable));
                pcmBuffer = pcmBuffer.slice(usable);
              }
            }
          }

          if (headerSkipped && pcmBuffer.length >= 2) {
            const usable = pcmBuffer.length - (pcmBuffer.length % 2);
            if (usable > 0) lastSource = scheduleChunk(pcmBuffer.slice(0, usable));
          }

          if (lastSource && audioCtx.state !== "closed") {
            await Promise.race([
              new Promise((resolve) => { lastSource.onended = resolve; }),
              // Safety: resolve if context gets closed by stopSpeaking()
              new Promise((resolve) => {
                const check = setInterval(() => {
                  if (!audioCtxRef.current || audioCtx.state === "closed" || signal.aborted) {
                    clearInterval(check);
                    resolve();
                  }
                }, 50);
              }),
            ]);
          }
          if (ttsIntervalRef.current) { clearInterval(ttsIntervalRef.current); ttsIntervalRef.current = null; }
          setAudioLevel(0);
          if (audioCtx.state !== "closed") { try { await audioCtx.close(); } catch {} }
          audioCtxRef.current = null;
          isSpeakingRef.current = false;
        } catch (e) {
          if (e.name !== "AbortError") console.error("[TTS]", e);
          setAudioLevel(0);
          isSpeakingRef.current = false;
        }
      }

      pipelineRunningRef.current = false;
      if (!signal.aborted) setStatus("Ready");
    },
    [messages, voice, autoSpeak, stopSpeaking, playbackSpeed]
  );

  // Keep runPipelineRef in sync for VAD callback
  runPipelineRef.current = runPipeline;

  const handleMicClick = useCallback(async () => {
    if (handsFree) {
      // In hands-free mode, mic button acts as instant interrupt
      if (pipelineRunningRef.current || isSpeakingRef.current || status === "Speaking..." || status === "Thinking..." || status === "Transcribing...") {
        stopSpeaking();
        // VAD will auto-resume listening
      }
      return;
    }
    // Push-to-talk mode
    if (isSpeakingRef.current || status === "Speaking..." || status === "Thinking...") {
      stopSpeaking();
      startRecording();
      return;
    }
    if (recording) {
      const blob = await stopRecording();
      runPipeline(null, blob);
    } else {
      startRecording();
    }
  }, [recording, stopRecording, startRecording, runPipeline, stopSpeaking, status, handsFree]);

  const handleTextSubmit = (e) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    const text = textInput.trim();
    setTextInput("");
    runPipeline(text);
  };

  // Latest assistant message for display under orb
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");

  const statusLabel = {
    Ready: handsFree ? "Listening" : "Ready",
    "Listening...": "Listening",
    "Verifying...": "Verifying",
    "Transcribing...": "Transcribing",
    "Thinking...": "Thinking",
    "Speaking...": "Speaking",
    "Interrupted": "Interrupted",
    "Transcription error": "Error",
    "TTS error": "Error",
    "Mic error": "Error",
  }[status] || status;

  return (
    <div style={{ ...st.root, background: t.bg, color: t.text }}>
      {/* Header */}
      <header style={{ ...st.header, borderBottom: `0.5px solid ${t.separator}` }}>
        <div style={st.logo}>
          <span style={{ ...st.logoText, color: t.logoText }}>CSEM</span>
          <span style={{ ...st.logoDivider, background: t.divider }} />
          <span style={{ ...st.logoSub, color: t.textSecondary }}>Voice</span>
        </div>
        <div style={st.headerRight}>
          <button onClick={() => setDark(!dark)} style={{ ...st.themeToggle, color: t.toggleIcon }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              {dark ? (
                <><circle cx="12" cy="12" r="5" /><line x1="12" y1="1" x2="12" y2="3" /><line x1="12" y1="21" x2="12" y2="23" /><line x1="4.22" y1="4.22" x2="5.64" y2="5.64" /><line x1="18.36" y1="18.36" x2="19.78" y2="19.78" /><line x1="1" y1="12" x2="3" y2="12" /><line x1="21" y1="12" x2="23" y2="12" /><line x1="4.22" y1="19.78" x2="5.64" y2="18.36" /><line x1="18.36" y1="5.64" x2="19.78" y2="4.22" /></>
              ) : (
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              )}
            </svg>
          </button>
        </div>
      </header>

      {/* ── Orb Section ── */}
      <div style={st.orbSection}>
        <div
          style={{ ...st.orbGlow, cursor: pipelineRunningRef.current ? "pointer" : "default" }}
          onClick={() => { if (pipelineRunningRef.current || status === "Speaking..." || status === "Thinking..." || status === "Transcribing...") stopSpeaking(); }}
          title={pipelineRunningRef.current ? "Click to stop" : undefined}
        >
          <OrbWrapper status={status} audioLevel={audioLevel} dark={dark} />
        </div>
        <div style={{ ...st.statusLabel, color: t.textTertiary }}>{statusLabel}</div>
        {lastAssistant && (
          <div style={{ ...st.orbText, color: t.text }}>
            <span style={lastAssistant.thinking ? { opacity: 0.4, fontStyle: "italic" } : {}}>
              {lastAssistant.content.length > 200
                ? lastAssistant.content.slice(0, 200) + "..."
                : lastAssistant.content}
            </span>
          </div>
        )}
        {!lastAssistant && (
          <div style={{ ...st.orbText, color: t.textTertiary }}>
            {handsFree ? "Just start talking" : "Tap the microphone or type a message"}
          </div>
        )}
      </div>

      {/* ── Chat History ── */}
      <div style={{ ...st.chatSection, background: t.chatBg, borderTop: `0.5px solid ${t.separator}` }}>
        <div style={st.chatScroll}>
          {messages.map((msg, i) => (
            <div key={i} style={{ ...st.chatMsg, justifyContent: msg.role === "user" ? "flex-end" : "flex-start" }}>
              <div style={{
                ...st.chatBubble,
                ...(msg.role === "user"
                  ? { background: t.userBubble, color: "#fff" }
                  : { background: t.aiBubble, color: t.text, boxShadow: t.aiBubbleShadow }),
                ...(msg.role === "user" ? { borderBottomRightRadius: "4px" } : { borderBottomLeftRadius: "4px" }),
              }}>
                {msg.content}
              </div>
            </div>
          ))}
          <div ref={chatEndRef} />
        </div>
      </div>

      {/* ── Controls ── */}
      <div style={{ ...st.controls, background: t.surface, borderTop: `0.5px solid ${t.separator}` }}>
        <div style={st.voiceRow}>
          {VOICES.map((v) => (
            <button
              key={v}
              onClick={() => setVoice(v)}
              style={{
                ...st.voiceBtn,
                background: t.btnBg,
                color: t.btnText,
                ...(voice === v ? { background: t.accentBg, color: t.accentText } : {}),
              }}
            >
              {v.charAt(0).toUpperCase() + v.slice(1).replace("_", " ")}
            </button>
          ))}
          <button
            onClick={() => setAutoSpeak(!autoSpeak)}
            style={{
              ...st.voiceBtn,
              marginLeft: "auto",
              background: t.btnBg,
              color: t.btnText,
              ...(autoSpeak ? { background: t.ttsBg, color: t.ttsText } : {}),
            }}
          >
            {autoSpeak ? "TTS On" : "TTS Off"}
          </button>
          <button
            onClick={() => setHandsFree(!handsFree)}
            style={{
              ...st.voiceBtn,
              background: t.btnBg,
              color: t.btnText,
              ...(handsFree ? { background: "rgba(90,200,250,0.15)", color: "rgba(70,180,230,0.9)" } : {}),
            }}
          >
            {handsFree ? "Hands-free" : "Push-to-talk"}
          </button>
        </div>

        <div style={st.inputRow}>
          <button
            onClick={handleMicClick}
            style={{
              ...st.micBtn,
              background: handsFree
                ? (recording ? "rgba(255,69,58,0.12)" : "rgba(90,200,250,0.12)")
                : (recording ? "rgba(255,69,58,0.12)" : t.micBg),
              color: handsFree
                ? (recording ? "#FF453A" : "rgba(70,180,230,0.9)")
                : (recording ? "#FF453A" : t.micColor),
              ...(recording ? { animation: "pulse 1.2s ease-in-out infinite" } : {}),
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {recording && !handsFree ? (
                <rect x="6" y="6" width="12" height="12" rx="2" />
              ) : (
                <>
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" y1="19" x2="12" y2="23" />
                  <line x1="8" y1="23" x2="16" y2="23" />
                </>
              )}
            </svg>
          </button>

          {/* Sensitivity settings button */}
          <div style={{ position: "relative" }}>
            <button
              onClick={() => setShowSettings(!showSettings)}
              style={{
                width: "34px", height: "34px", borderRadius: "50%", border: "none",
                background: showSettings ? t.accentBg : "transparent",
                color: showSettings ? t.accentText : t.btnText,
                cursor: "pointer", display: "flex", alignItems: "center",
                justifyContent: "center", padding: 0, transition: "all 0.2s",
              }}
              title="Mic sensitivity"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>

            {/* Settings popover */}
            {showSettings && (
              <div style={{
                position: "absolute", bottom: "44px", left: "50%", transform: "translateX(-50%)",
                background: dark ? "rgba(30,30,34,0.95)" : "rgba(255,255,255,0.95)",
                backdropFilter: "blur(20px)", WebkitBackdropFilter: "blur(20px)",
                borderRadius: "14px", padding: "14px 16px", minWidth: "220px",
                boxShadow: dark
                  ? "0 4px 20px rgba(0,0,0,0.5), 0 0 0 0.5px rgba(255,255,255,0.08)"
                  : "0 4px 20px rgba(0,0,0,0.12), 0 0 0 0.5px rgba(0,0,0,0.06)",
                zIndex: 100,
              }}>
                {/* Mic Sensitivity */}
                <div style={{
                  fontSize: "11px", fontWeight: 600, letterSpacing: "0.5px",
                  textTransform: "uppercase", color: t.textTertiary, marginBottom: "8px",
                }}>
                  Mic Sensitivity
                </div>
                <input
                  type="range" min="0" max="100" value={sensitivity}
                  onChange={(e) => setSensitivity(Number(e.target.value))}
                  style={{ width: "100%", accentColor: dark ? "rgba(130,170,220,0.9)" : "rgba(70,110,160,0.9)" }}
                />
                <div style={{
                  display: "flex", justifyContent: "space-between",
                  fontSize: "10px", color: t.textTertiary, marginTop: "2px",
                }}>
                  <span>Low</span>
                  <span>{sensitivity}%</span>
                  <span>High</span>
                </div>

                {/* Divider */}
                <div style={{ height: "1px", background: t.separator, margin: "10px 0" }} />

                {/* Speech Speed */}
                <div style={{
                  fontSize: "11px", fontWeight: 600, letterSpacing: "0.5px",
                  textTransform: "uppercase", color: t.textTertiary, marginBottom: "8px",
                }}>
                  Speech Speed
                </div>
                <input
                  type="range" min="70" max="150" value={Math.round(playbackSpeed * 100)}
                  onChange={(e) => setPlaybackSpeed(Number(e.target.value) / 100)}
                  style={{ width: "100%", accentColor: dark ? "rgba(130,170,220,0.9)" : "rgba(70,110,160,0.9)" }}
                />
                <div style={{
                  display: "flex", justifyContent: "space-between",
                  fontSize: "10px", color: t.textTertiary, marginTop: "2px",
                }}>
                  <span>0.7x</span>
                  <span>{playbackSpeed.toFixed(2)}x</span>
                  <span>1.5x</span>
                </div>
              </div>
            )}
          </div>

          <form onSubmit={handleTextSubmit} style={st.textForm}>
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Message..."
              style={{ ...st.textInput, background: t.inputBg, border: `0.5px solid ${t.inputBorder}`, color: t.text }}
            />
            <button type="submit" style={{ ...st.sendBtn, background: t.sendBg }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
            </button>
          </form>
        </div>
      </div>

      <style>{`
        @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
        ::selection { background: ${t.selection}; }
        * { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; box-sizing: border-box; }
        ::-webkit-scrollbar { width: 3px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${t.separator}; border-radius: 2px; }
        input::placeholder { color: ${t.placeholder} !important; }
        input:focus { border-color: ${t.focusBorder} !important; background: ${t.focusBg} !important; }
        button:hover { filter: brightness(${dark ? "1.15" : "0.92"}); }
        button:active { transform: scale(0.96); }
      `}</style>
    </div>
  );
}

const st = {
  root: {
    position: "relative",
    width: "100vw",
    height: "100vh",
    fontFamily: "-apple-system, 'SF Pro Display', 'SF Pro Text', 'Helvetica Neue', sans-serif",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    transition: "background 0.4s ease, color 0.4s ease",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "14px 24px",
    flexShrink: 0,
    zIndex: 10,
  },
  logo: { display: "flex", alignItems: "center", gap: "10px" },
  logoText: { fontSize: "17px", fontWeight: 700, letterSpacing: "-0.3px", transition: "color 0.4s" },
  logoDivider: { width: "1px", height: "16px", transition: "background 0.4s" },
  logoSub: { fontSize: "17px", fontWeight: 400, letterSpacing: "-0.3px", transition: "color 0.4s" },
  headerRight: { display: "flex", alignItems: "center", gap: "6px" },
  themeToggle: {
    width: "34px", height: "34px", borderRadius: "50%", border: "none",
    background: "transparent", cursor: "pointer", display: "flex",
    alignItems: "center", justifyContent: "center", padding: 0, transition: "color 0.3s",
  },

  // ── Orb area ──
  orbSection: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    padding: "16px 24px 12px",
    flexShrink: 0,
  },
  orbGlow: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: "12px",
  },
  statusLabel: {
    fontSize: "11px",
    fontWeight: 600,
    letterSpacing: "1.5px",
    textTransform: "uppercase",
    marginBottom: "8px",
    transition: "color 0.3s",
  },
  orbText: {
    fontSize: "15px",
    lineHeight: "1.5",
    textAlign: "center",
    maxWidth: "480px",
    letterSpacing: "-0.2px",
    transition: "color 0.3s",
    maxHeight: "68px",
    overflow: "hidden",
  },

  // ── Chat history (compact) ──
  chatSection: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    borderRadius: "16px 16px 0 0",
    margin: "8px 12px 0",
    overflow: "hidden",
    transition: "background 0.4s, border-color 0.4s",
  },
  chatScroll: {
    flex: 1,
    overflowY: "auto",
    padding: "12px 14px",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  chatMsg: {
    display: "flex",
  },
  chatBubble: {
    maxWidth: "80%",
    padding: "8px 12px",
    borderRadius: "14px",
    fontSize: "13px",
    lineHeight: "1.45",
    letterSpacing: "-0.15px",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    transition: "background 0.3s, color 0.3s",
  },

  // ── Controls ──
  controls: {
    flexShrink: 0,
    backdropFilter: "blur(40px) saturate(180%)",
    WebkitBackdropFilter: "blur(40px) saturate(180%)",
    padding: "8px 20px 22px",
    zIndex: 10,
    transition: "background 0.4s, border-color 0.4s",
  },
  voiceRow: {
    display: "flex", alignItems: "center", gap: "4px",
    marginBottom: "8px", flexWrap: "wrap",
  },
  voiceBtn: {
    border: "none", fontFamily: "-apple-system, 'SF Pro Text', sans-serif",
    fontSize: "11px", fontWeight: 500, padding: "4px 10px",
    borderRadius: "12px", cursor: "pointer", transition: "all 0.2s",
  },
  inputRow: { display: "flex", gap: "8px", alignItems: "center" },
  micBtn: {
    width: "46px", height: "46px", borderRadius: "50%", border: "none",
    cursor: "pointer", display: "flex", alignItems: "center",
    justifyContent: "center", flexShrink: 0, transition: "all 0.25s",
  },
  textForm: { display: "flex", flex: 1, gap: "8px" },
  textInput: {
    flex: 1, borderRadius: "22px", padding: "11px 16px",
    fontFamily: "-apple-system, 'SF Pro Text', sans-serif",
    fontSize: "14px", outline: "none", transition: "all 0.2s",
  },
  sendBtn: {
    width: "42px", height: "42px", borderRadius: "50%", border: "none",
    color: "#FFFFFF", cursor: "pointer", display: "flex",
    alignItems: "center", justifyContent: "center", flexShrink: 0, transition: "all 0.2s",
  },
};
