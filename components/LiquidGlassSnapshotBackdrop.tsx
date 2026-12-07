'use client';

import React, { useEffect, useRef } from 'react';
import html2canvas from 'html2canvas';
import { usePathname } from 'next/navigation';

interface LiquidGlassSnapshotBackdropProps {
    buttonRef: React.RefObject<HTMLButtonElement | null>;
}

const VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
    v_uv = a_position * 0.5 + 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

varying vec2 v_uv;

uniform sampler2D u_sceneTex;
uniform vec2 u_resolution;
uniform vec2 u_texSize;
uniform vec2 u_margin;

float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec2 gradRoundedBox(vec2 p, vec2 b, float r) {
    const float eps = 0.75;
    float dx = sdRoundedBox(p + vec2(eps, 0.0), b, r) - sdRoundedBox(p - vec2(eps, 0.0), b, r);
    float dy = sdRoundedBox(p + vec2(0.0, eps), b, r) - sdRoundedBox(p - vec2(0.0, eps), b, r);
    vec2 g = vec2(dx, dy);
    float len = length(g);
    return len > 0.0001 ? g / len : vec2(0.0);
}

vec3 sampleScene(vec2 px) {
    vec2 texPx = clamp(px + u_margin, vec2(0.0), u_texSize - vec2(1.0));
    vec2 uv = vec2(texPx.x / u_texSize.x, 1.0 - texPx.y / u_texSize.y);
    return texture2D(u_sceneTex, uv).rgb;
}

void main() {
    vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_resolution;

    vec2 btnCenter = u_resolution * 0.5;
    vec2 btnHalf = u_resolution * 0.5;
    float btnRadius = min(btnHalf.x, btnHalf.y);

    float dBtn = sdRoundedBox(px - btnCenter, btnHalf, btnRadius);
    vec2 normal = gradRoundedBox(px - btnCenter, btnHalf, btnRadius);

    // Mesma matemática SDF de refração do botão de idioma
    float bevelWidth = 9.0;
    float edgeFactor = smoothstep(-bevelWidth, 0.0, dBtn);
    float strength = 10.0 * edgeFactor * edgeFactor;

    vec2 refractedPx = px - normal * strength;

    float disp = 1.2 * edgeFactor;
    float r = sampleScene(refractedPx - normal * disp).r;
    float g = sampleScene(refractedPx).g;
    float b = sampleScene(refractedPx + normal * disp).b;

    vec3 glassColor = mix(vec3(r, g, b), vec3(0.03, 0.09, 0.06), 0.42);
    gl_FragColor = vec4(glassColor, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

const CAPTURE_MARGIN = 24;

export function LiquidGlassSnapshotBackdrop({ buttonRef }: LiquidGlassSnapshotBackdropProps) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const pathname = usePathname();

    useEffect(() => {
        const canvas = canvasRef.current;
        const button = buttonRef.current;
        if (!canvas || !button) return;

        const gl = canvas.getContext('webgl', { alpha: false, antialias: true });
        if (!gl) return;

        const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
        if (!vs || !fs) return;

        const program = gl.createProgram();
        if (!program) return;
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
            gl.STATIC_DRAW
        );

        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            1,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            new Uint8Array([255, 255, 255, 255])
        );

        const posLoc = gl.getAttribLocation(program, 'a_position');
        const texLoc = gl.getUniformLocation(program, 'u_sceneTex');
        const resLoc = gl.getUniformLocation(program, 'u_resolution');
        const texSizeLoc = gl.getUniformLocation(program, 'u_texSize');
        const marginLoc = gl.getUniformLocation(program, 'u_margin');

        let disposed = false;
        let isCapturing = false;
        let pendingCapture = false;
        let texWidth = 1;
        let texHeight = 1;

        const draw = () => {
            if (disposed) return;
            const rect = button.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return;

            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = Math.round(rect.width * dpr);
            const h = Math.round(rect.height * dpr);
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }

            gl.viewport(0, 0, w, h);
            gl.useProgram(program);

            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.uniform1i(texLoc, 0);

            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

            gl.uniform2f(resLoc, rect.width, rect.height);
            gl.uniform2f(texSizeLoc, texWidth, texHeight);
            gl.uniform2f(marginLoc, CAPTURE_MARGIN, CAPTURE_MARGIN);

            gl.drawArrays(gl.TRIANGLES, 0, 6);
        };

        const captureRegion = async () => {
            if (disposed) return;
            if (isCapturing) {
                pendingCapture = true;
                return;
            }
            const rect = button.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return;

            isCapturing = true;
            try {
                const snap = await html2canvas(document.body, {
                    x: Math.max(0, rect.left + window.scrollX - CAPTURE_MARGIN),
                    y: Math.max(0, rect.top + window.scrollY - CAPTURE_MARGIN),
                    width: rect.width + CAPTURE_MARGIN * 2,
                    height: rect.height + CAPTURE_MARGIN * 2,
                    scale: 1,
                    logging: false,
                    useCORS: true,
                    backgroundColor: null,
                    ignoreElements: (el) => el.id === 'floating-report-button',
                });
                if (disposed) return;

                texWidth = snap.width || 1;
                texHeight = snap.height || 1;
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, snap);
                draw();
            } catch {
                // Mantém a última textura válida em caso de falha pontual de captura
            } finally {
                isCapturing = false;
                if (pendingCapture && !disposed) {
                    pendingCapture = false;
                    void captureRegion();
                }
            }
        };

        void captureRegion();

        let scrollRaf = 0;
        const onScroll = () => {
            if (scrollRaf) return;
            scrollRaf = requestAnimationFrame(() => {
                scrollRaf = 0;
                void captureRegion();
            });
        };

        const onResize = () => void captureRegion();
        const onTransitionEnd = () => void captureRegion();

        let mutationTimer: ReturnType<typeof setTimeout> | null = null;
        const targetNode = document.querySelector('main') || document.body;
        const mo = new MutationObserver(() => {
            if (mutationTimer) clearTimeout(mutationTimer);
            mutationTimer = setTimeout(() => {
                void captureRegion();
            }, 150);
        });
        mo.observe(targetNode, { childList: true, subtree: true, attributes: false });

        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onResize);
        button.addEventListener('transitionend', onTransitionEnd);

        return () => {
            disposed = true;
            if (scrollRaf) cancelAnimationFrame(scrollRaf);
            if (mutationTimer) clearTimeout(mutationTimer);
            mo.disconnect();
            window.removeEventListener('scroll', onScroll);
            window.removeEventListener('resize', onResize);
            button.removeEventListener('transitionend', onTransitionEnd);
            gl.deleteTexture(texture);
            gl.deleteProgram(program);
            gl.deleteShader(vs);
            gl.deleteShader(fs);
            gl.deleteBuffer(buffer);
        };
    }, [buttonRef, pathname]);

    return (
        <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full rounded-[inherit]"
        />
    );
}
