import { MutableRefObject, useEffect, useRef } from 'react';
import { OrbVisualState } from '../types';
import { getAnalyserEnergy } from '../lib/pcm';

interface VoiceOrbProps {
  state: OrbVisualState;
  inputAnalyserRef: MutableRefObject<AnalyserNode | null>;
  outputAnalyserRef: MutableRefObject<AnalyserNode | null>;
  size?: 'lg' | 'md' | 'sm' | 'xs';
  onClick?: () => void;
}

export function VoiceOrb({
  state,
  inputAnalyserRef,
  outputAnalyserRef,
  size = 'lg',
  onClick,
}: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbVisualState>(state);
  const energyRef = useRef(0);
  const phaseRef = useRef(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const inputBuf = new Float32Array(new ArrayBuffer(512 * 4));
    const outputBuf = new Float32Array(new ArrayBuffer(512 * 4));

    let rafId = 0;
    let lastTime = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const drawBlob = (
      cx: number,
      cy: number,
      baseR: number,
      phase: number,
      amp: number,
      freq1: number,
      freq2: number,
      offset: number
    ) => {
      const steps = 96;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        const n1 = Math.sin(theta * freq1 + phase * 1.4 + offset);
        const n2 = Math.cos(theta * freq2 - phase * 1.9 + offset * 1.7);
        const n3 = Math.sin(theta * (freq1 + freq2) * 0.5 + phase * 2.2 - offset);
        const r = baseR + (n1 * 0.5 + n2 * 0.32 + n3 * 0.18) * amp;
        const x = cx + Math.cos(theta) * r;
        const y = cy + Math.sin(theta) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      const cx = w / 2;
      const cy = h / 2;
      const minDim = Math.min(w, h);
      const coreR = minDim * 0.25;

      const currentState = stateRef.current;

      // Sample real-time energy from the active audio analyser
      let targetEnergy = 0;
      if (currentState === 'speaking') {
        targetEnergy = Math.max(
          getAnalyserEnergy(outputAnalyserRef.current, outputBuf),
          0.14
        );
      } else if (currentState === 'listening') {
        targetEnergy = getAnalyserEnergy(inputAnalyserRef.current, inputBuf);
      } else if (currentState === 'connecting') {
        targetEnergy = 0.22;
      } else if (currentState === 'reconnecting') {
        targetEnergy = 0.12;
      }

      const smoothing = targetEnergy > energyRef.current ? 0.24 : 0.085;
      energyRef.current += (targetEnergy - energyRef.current) * smoothing;
      const e = energyRef.current;

      const speed =
        reducedMotion
          ? 0
          : currentState === 'speaking'
            ? 1.5 + e * 2.2
            : currentState === 'listening'
              ? 0.95 + e * 1.4
              : currentState === 'connecting'
                ? 1.9
                : currentState === 'reconnecting'
                  ? 1.2
                  : 0.42;

      phaseRef.current += dt * speed;
      const p = phaseRef.current;

      ctx.clearRect(0, 0, w, h);

      // Ambient radial aura
      const auraScale =
        currentState === 'speaking'
          ? 1.85 + e * 0.52
          : currentState === 'listening'
            ? 1.62 + e * 0.44
            : currentState === 'connecting'
              ? 1.55
              : currentState === 'reconnecting'
                ? 1.48
                : currentState === 'muted'
                  ? 1.28
                  : 1.42 + Math.sin(p * 1.2) * 0.04;

      const auraGrad = ctx.createRadialGradient(cx, cy, coreR * 0.3, cx, cy, coreR * auraScale);
      if (currentState === 'speaking') {
        auraGrad.addColorStop(0, `rgba(99, 102, 241, ${0.34 + e * 0.2})`);
        auraGrad.addColorStop(0.45, `rgba(56, 189, 248, ${0.18 + e * 0.12})`);
        auraGrad.addColorStop(1, 'rgba(9, 9, 11, 0)');
      } else if (currentState === 'listening') {
        auraGrad.addColorStop(0, `rgba(34, 211, 238, ${0.26 + e * 0.22})`);
        auraGrad.addColorStop(0.5, `rgba(99, 102, 241, ${0.14 + e * 0.1})`);
        auraGrad.addColorStop(1, 'rgba(9, 9, 11, 0)');
      } else if (currentState === 'connecting') {
        auraGrad.addColorStop(0, 'rgba(129, 140, 248, 0.22)');
        auraGrad.addColorStop(0.55, 'rgba(34, 211, 238, 0.09)');
        auraGrad.addColorStop(1, 'rgba(9, 9, 11, 0)');
      } else if (currentState === 'reconnecting') {
        auraGrad.addColorStop(0, 'rgba(245, 158, 11, 0.16)');
        auraGrad.addColorStop(0.55, 'rgba(113, 113, 122, 0.06)');
        auraGrad.addColorStop(1, 'rgba(9, 9, 11, 0)');
      } else if (currentState === 'muted') {
        auraGrad.addColorStop(0, 'rgba(82, 82, 91, 0.16)');
        auraGrad.addColorStop(1, 'rgba(9, 9, 11, 0)');
      } else {
        auraGrad.addColorStop(0, 'rgba(99, 102, 241, 0.16)');
        auraGrad.addColorStop(0.55, 'rgba(34, 211, 238, 0.05)');
        auraGrad.addColorStop(1, 'rgba(9, 9, 11, 0)');
      }

      ctx.fillStyle = auraGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * auraScale, 0, Math.PI * 2);
      ctx.fill();

      // Subtle outer echo ring when actively listening or speaking
      if (currentState === 'listening' || currentState === 'speaking') {
        const ringR = coreR * (1.26 + e * 0.22 + Math.sin(p * 1.4) * 0.025);
        ctx.save();
        ctx.strokeStyle =
          currentState === 'speaking'
            ? `rgba(129, 140, 248, ${0.18 + e * 0.28})`
            : `rgba(34, 211, 238, ${0.2 + e * 0.3})`;
        ctx.lineWidth = 1;
        drawBlob(cx, cy, ringR, p * 0.8, 2.5 + e * 9, 3, 5, 0.8);
        ctx.stroke();
        ctx.restore();
      }

      // Main orb body radius breathes subtly with state and audio amplitude
      const pulseR =
        coreR *
        (1 +
          (currentState === 'speaking'
            ? e * 0.16 + Math.sin(p * 1.8) * 0.015
            : currentState === 'listening'
              ? e * 0.13 + Math.sin(p * 1.3) * 0.012
              : currentState === 'idle'
                ? Math.sin(p * 1.1) * 0.018
                : currentState === 'reconnecting'
                  ? Math.sin(p * 2.2) * 0.022
                  : 0));

      const waveAmp =
        reducedMotion
          ? 0
          : currentState === 'speaking'
            ? 2.2 + e * 10.5
            : currentState === 'listening'
              ? 1.5 + e * 7.5
              : currentState === 'connecting'
                ? 2.0
                : currentState === 'muted'
                  ? 0
                  : 1.0;

      // Clipped obsidian glass core with internal luminous plasma gradients
      ctx.save();
      drawBlob(cx, cy, pulseR, p, waveAmp, 3, 4, 0);
      ctx.clip();

      const baseGrad = ctx.createRadialGradient(
        cx - pulseR * 0.26,
        cy - pulseR * 0.3,
        pulseR * 0.08,
        cx,
        cy,
        pulseR * 1.12
      );
      if (currentState === 'muted') {
        baseGrad.addColorStop(0, '#27272A');
        baseGrad.addColorStop(0.6, '#141417');
        baseGrad.addColorStop(1, '#09090B');
      } else if (currentState === 'reconnecting') {
        baseGrad.addColorStop(0, '#3F3021');
        baseGrad.addColorStop(0.6, '#1C1612');
        baseGrad.addColorStop(1, '#09090B');
      } else {
        baseGrad.addColorStop(0, '#1E1B4B');
        baseGrad.addColorStop(0.58, '#0F1020');
        baseGrad.addColorStop(1, '#09090B');
      }
      ctx.fillStyle = baseGrad;
      ctx.fillRect(cx - pulseR * 1.4, cy - pulseR * 1.4, pulseR * 2.8, pulseR * 2.8);

      // Internal drifting luminous fluid ribbons
      if (currentState !== 'muted') {
        ctx.globalCompositeOperation = 'screen';

        const layer1X = cx + Math.cos(p * 0.9) * pulseR * 0.28;
        const layer1Y = cy + Math.sin(p * 0.7) * pulseR * 0.24;
        const l1Grad = ctx.createRadialGradient(
          layer1X,
          layer1Y,
          0,
          layer1X,
          layer1Y,
          pulseR * (0.9 + e * 0.22)
        );
        if (currentState === 'reconnecting') {
          l1Grad.addColorStop(0, 'rgba(245, 158, 11, 0.38)');
          l1Grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        } else if (currentState === 'listening') {
          l1Grad.addColorStop(0, `rgba(34, 211, 238, ${0.55 + e * 0.32})`);
          l1Grad.addColorStop(0.6, `rgba(56, 189, 248, ${0.22 + e * 0.16})`);
          l1Grad.addColorStop(1, 'rgba(9, 9, 11, 0)');
        } else if (currentState === 'speaking') {
          l1Grad.addColorStop(0, `rgba(129, 140, 248, ${0.72 + e * 0.24})`);
          l1Grad.addColorStop(0.55, `rgba(99, 102, 241, ${0.34 + e * 0.2})`);
          l1Grad.addColorStop(1, 'rgba(9, 9, 11, 0)');
        } else {
          l1Grad.addColorStop(0, 'rgba(99, 102, 241, 0.42)');
          l1Grad.addColorStop(1, 'rgba(9, 9, 11, 0)');
        }
        ctx.fillStyle = l1Grad;
        ctx.beginPath();
        ctx.arc(layer1X, layer1Y, pulseR * 1.15, 0, Math.PI * 2);
        ctx.fill();

        const layer2X = cx + Math.cos(-p * 0.8 + 2.1) * pulseR * 0.32;
        const layer2Y = cy + Math.sin(-p * 1.05 + 1.2) * pulseR * 0.28;
        const l2Grad = ctx.createRadialGradient(
          layer2X,
          layer2Y,
          0,
          layer2X,
          layer2Y,
          pulseR * (0.8 + e * 0.26)
        );
        if (currentState === 'reconnecting') {
          l2Grad.addColorStop(0, 'rgba(217, 119, 6, 0.24)');
          l2Grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        } else if (currentState === 'speaking') {
          l2Grad.addColorStop(0, `rgba(34, 211, 238, ${0.62 + e * 0.3})`);
          l2Grad.addColorStop(0.55, `rgba(56, 189, 248, ${0.22 + e * 0.14})`);
          l2Grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        } else if (currentState === 'listening') {
          l2Grad.addColorStop(0, `rgba(99, 102, 241, ${0.42 + e * 0.22})`);
          l2Grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        } else {
          l2Grad.addColorStop(0, 'rgba(34, 211, 238, 0.28)');
          l2Grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        }
        ctx.fillStyle = l2Grad;
        ctx.beginPath();
        ctx.arc(layer2X, layer2Y, pulseR * 1.1, 0, Math.PI * 2);
        ctx.fill();

        // Crisp subtle top specular sheen
        const sheen = ctx.createRadialGradient(
          cx - pulseR * 0.28,
          cy - pulseR * 0.34,
          0,
          cx - pulseR * 0.28,
          cy - pulseR * 0.34,
          pulseR * 0.72
        );
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
        sheen.addColorStop(0.4, 'rgba(255, 255, 255, 0.05)');
        sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = sheen;
        ctx.beginPath();
        ctx.arc(cx - pulseR * 0.28, cy - pulseR * 0.34, pulseR * 0.72, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Delicate luminous rim stroke
      ctx.save();
      drawBlob(cx, cy, pulseR, p, waveAmp, 3, 4, 0);
      const rimGrad = ctx.createLinearGradient(
        cx - pulseR,
        cy - pulseR,
        cx + pulseR,
        cy + pulseR
      );
      if (currentState === 'speaking') {
        rimGrad.addColorStop(0, `rgba(165, 180, 252, ${0.58 + e * 0.3})`);
        rimGrad.addColorStop(0.5, `rgba(34, 211, 238, ${0.42 + e * 0.25})`);
        rimGrad.addColorStop(1, 'rgba(99, 102, 241, 0.24)');
      } else if (currentState === 'listening') {
        rimGrad.addColorStop(0, `rgba(103, 232, 249, ${0.6 + e * 0.28})`);
        rimGrad.addColorStop(1, 'rgba(99, 102, 241, 0.28)');
      } else if (currentState === 'reconnecting') {
        rimGrad.addColorStop(0, 'rgba(245, 158, 11, 0.45)');
        rimGrad.addColorStop(1, 'rgba(63, 63, 70, 0.25)');
      } else if (currentState === 'muted') {
        rimGrad.addColorStop(0, 'rgba(113, 113, 122, 0.35)');
        rimGrad.addColorStop(1, 'rgba(39, 39, 42, 0.4)');
      } else {
        rimGrad.addColorStop(0, 'rgba(129, 140, 248, 0.34)');
        rimGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.16)');
        rimGrad.addColorStop(1, 'rgba(39, 39, 42, 0.45)');
      }
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = currentState === 'speaking' || currentState === 'listening' ? 1.5 : 1;
      ctx.stroke();
      ctx.restore();

      // Sweeping orbital arc when connecting
      if (currentState === 'connecting') {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(p * 1.4);
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.72)';
        ctx.lineWidth = 1.75;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, coreR * 1.24, -0.4, 0.9);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(129, 140, 248, 0.52)';
        ctx.beginPath();
        ctx.arc(0, 0, coreR * 1.24, Math.PI - 0.3, Math.PI + 0.7);
        ctx.stroke();
        ctx.restore();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [inputAnalyserRef, outputAnalyserRef]);

  const sizeClass =
    size === 'lg'
      ? 'h-[300px] w-[300px] sm:h-[360px] sm:w-[360px] md:h-[400px] md:w-[400px]'
      : size === 'md'
        ? 'h-[240px] w-[240px] sm:h-[290px] sm:w-[290px] lg:h-[320px] lg:w-[320px]'
        : size === 'sm'
          ? 'h-[116px] w-[116px]'
          : 'h-[34px] w-[34px] shrink-0';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={state === 'idle' ? 'Start voice call' : 'Voice orb'}
      className={`group relative flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50 transition-transform duration-200 ease-out cursor-pointer ${
        state === 'idle' ? 'hover:scale-[1.03] active:scale-[0.98]' : ''
      } ${sizeClass}`}
    >
      <canvas ref={canvasRef} className="h-full w-full block" />
    </button>
  );
}
