'use client';

import React, { useEffect, useRef } from 'react';

interface LiquidGlassBackdropProps {
    buttonRef: React.RefObject<HTMLButtonElement | null>;
    cardRef?: React.RefObject<HTMLDivElement | null>;
    transparentCenter?: boolean;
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

uniform vec2 u_resolution;
uniform vec4 u_cardRect;     // x, y, width, height em pixels relativos ao botão (origem topo-esquerda)
uniform float u_cardRadius;
uniform vec3 u_bgColor;
uniform vec3 u_cardColor;
uniform float u_transparentCenter;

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
    vec2 cardCenter = u_cardRect.xy + u_cardRect.zw * 0.5;
    vec2 cardHalf = u_cardRect.zw * 0.5;
    float dCard = sdRoundedBox(px - cardCenter, cardHalf, u_cardRadius);
    float mask = 1.0 - smoothstep(-0.75, 0.75, dCard);
    return mix(u_bgColor, u_cardColor, mask);
}

void main() {
    // Coordenada em pixels com origem no topo-esquerdo do botão
    vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_resolution;

    vec2 btnCenter = u_resolution * 0.5;
    vec2 btnHalf = u_resolution * 0.5;
    float btnRadius = min(btnHalf.x, btnHalf.y);

    float dBtn = sdRoundedBox(px - btnCenter, btnHalf, btnRadius);
    vec2 normal = gradRoundedBox(px - btnCenter, btnHalf, btnRadius);

    // Chanfro/menisco convexo nas bordas arredondadas
    float bevelWidth = 9.0;
    float edgeFactor = smoothstep(-bevelWidth, 0.0, dBtn);
    float strength = 10.0 * edgeFactor * edgeFactor;

    // Puxa o fundo de fora para dentro na direção da normal (lente convexa)
    vec2 refractedPx = px - normal * strength;

    // Sutil dispersão cromática prismática nas quinas
    float disp = 1.2 * edgeFactor;
    float r = sampleScene(refractedPx - normal * disp).r;
    float g = sampleScene(refractedPx).g;
    float b = sampleScene(refractedPx + normal * disp).b;

    // Película de vidro fumê translúcido (verde-grafite) para alto contraste do texto branco sem sombras
    vec3 glassColor = mix(vec3(r, g, b), vec3(0.03, 0.09, 0.06), 0.42);
    float alpha = mix(1.0, smoothstep(0.0, 0.35, edgeFactor), u_transparentCenter);

    gl_FragColor = vec4(glassColor, alpha);
}
`;

function parseCssColor(cssColor: string, fallback: [number, number, number]): [number, number, number] {
    const match = cssColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!match) return fallback;
    return [Number(match[1]) / 255, Number(match[2]) / 255, Number(match[3]) / 255];
}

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

export function LiquidGlassBackdrop({ buttonRef, cardRef, transparentCenter = false }: LiquidGlassBackdropProps) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const button = buttonRef.current;
        if (!canvas || !button) return;

        const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false });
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

        const posLoc = gl.getAttribLocation(program, 'a_position');
        const resLoc = gl.getUniformLocation(program, 'u_resolution');
        const cardRectLoc = gl.getUniformLocation(program, 'u_cardRect');
        const cardRadiusLoc = gl.getUniformLocation(program, 'u_cardRadius');
        const bgColorLoc = gl.getUniformLocation(program, 'u_bgColor');
        const cardColorLoc = gl.getUniformLocation(program, 'u_cardColor');
        const transparentCenterLoc = gl.getUniformLocation(program, 'u_transparentCenter');

        const render = () => {
            const btnRect = button.getBoundingClientRect();
            if (btnRect.width === 0 || btnRect.height === 0) return;

            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const width = Math.round(btnRect.width * dpr);
            const height = Math.round(btnRect.height * dpr);

            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }

            const cardEl =
                cardRef?.current ??
                (document.querySelector('.rounded-2xl.shadow-2xl') as HTMLElement | null);
            const cardRect = cardEl
                ? cardEl.getBoundingClientRect()
                : { left: -9999, top: -9999, width: 0, height: 0 };

            const parentBg = button.parentElement
                ? parseCssColor(getComputedStyle(button.parentElement).backgroundColor, [0, 0.518, 0.239])
                : ([0, 0.518, 0.239] as [number, number, number]);

            const cardBg = cardEl
                ? parseCssColor(getComputedStyle(cardEl).backgroundColor, [1, 1, 1])
                : ([1, 1, 1] as [number, number, number]);

            gl.viewport(0, 0, width, height);
            gl.useProgram(program);

            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

            gl.uniform2f(resLoc, btnRect.width, btnRect.height);
            gl.uniform4f(
                cardRectLoc,
                cardRect.left - btnRect.left,
                cardRect.top - btnRect.top,
                cardRect.width,
                cardRect.height
            );
            gl.uniform1f(cardRadiusLoc, 16.0);
            gl.uniform3f(bgColorLoc, parentBg[0], parentBg[1], parentBg[2]);
            gl.uniform3f(cardColorLoc, cardBg[0], cardBg[1], cardBg[2]);
            gl.uniform1f(transparentCenterLoc, transparentCenter ? 1.0 : 0.0);

            gl.drawArrays(gl.TRIANGLES, 0, 6);
        };

        render();
        const ro = new ResizeObserver(render);
        ro.observe(button);
        if (cardRef?.current) ro.observe(cardRef.current);
        window.addEventListener('resize', render);

        let animId = 0;
        let animating = false;
        const tick = () => {
            render();
            if (animating) {
                animId = requestAnimationFrame(tick);
            }
        };
        const onTransitionStart = () => {
            if (!animating) {
                animating = true;
                animId = requestAnimationFrame(tick);
            }
        };
        const onTransitionEnd = () => {
            animating = false;
            cancelAnimationFrame(animId);
            render();
        };

        button.addEventListener('transitionstart', onTransitionStart);
        button.addEventListener('transitionend', onTransitionEnd);

        return () => {
            ro.disconnect();
            window.removeEventListener('resize', render);
            button.removeEventListener('transitionstart', onTransitionStart);
            button.removeEventListener('transitionend', onTransitionEnd);
            cancelAnimationFrame(animId);
            gl.deleteProgram(program);
            gl.deleteShader(vs);
            gl.deleteShader(fs);
            gl.deleteBuffer(buffer);
        };
    }, [buttonRef, cardRef, transparentCenter]);

    return (
        <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full rounded-[inherit]"
        />
    );
}
