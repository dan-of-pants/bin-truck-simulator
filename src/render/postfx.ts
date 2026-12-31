import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { GraphicsQuality } from '../types';

const DEFAULT_BLOOM_THRESHOLD = 0.92;
const DEFAULT_BLOOM_STRENGTH = 0.34;
const DEFAULT_BLOOM_RADIUS = 0.4;

/**
 * Selective half/reduced-resolution bloom pipeline built on Three.js EffectComposer.
 * Only bright emissive elements (headlights, roof beacons, police lightbars, turbo flames,
 * BBQ fireballs, lit night windows, glowing hospital cross) exceed the high threshold.
 *
 * Lazily allocates its EffectComposer & render targets ONLY when enabled, and disposes
 * them immediately when disabled so direct renderer.render(scene, camera) runs with
 * zero offscreen buffer allocation or MSAA resolve overhead.
 */
export class PostFxPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private enabled: boolean;
  private quality: GraphicsQuality;
  private nightIntensity = 0;
  private disposed = false;

  public constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialEnabled = false,
    initialQuality: GraphicsQuality = 'medium',
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.enabled = initialEnabled;
    this.quality = initialQuality;

    if (this.enabled) {
      this.initComposer();
    }
  }

  private getBloomResolutionScale(): number {
    return this.quality === 'high' ? 0.5 : 0.35;
  }

  private applyNightIntensityToPass(): void {
    if (!this.bloomPass) {
      return;
    }
    this.bloomPass.strength = 0.32 + this.nightIntensity * 0.2;
    this.bloomPass.threshold = 0.94 - this.nightIntensity * 0.08;
  }

  private initComposer(): void {
    if (this.disposed) {
      return;
    }
    try {
      const size = this.renderer.getSize(new THREE.Vector2());
      const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 720;
      const width = Math.max(1, Math.floor(size.width || fallbackW));
      const height = Math.max(1, Math.floor(size.height || fallbackH));

      const pixelRatio = this.renderer.getPixelRatio();
      const bloomScale = this.getBloomResolutionScale();
      const bloomW = Math.max(
        1,
        Math.floor(
          (typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : width) *
            bloomScale,
        ),
      );
      const bloomH = Math.max(
        1,
        Math.floor(
          (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : height) *
            bloomScale,
        ),
      );

      const rtWidth = Math.max(1, Math.floor(width * pixelRatio));
      const rtHeight = Math.max(1, Math.floor(height * pixelRatio));
      const isWebGL2 = this.renderer.capabilities.isWebGL2;
      const maxSamples = Math.max(0, this.renderer.capabilities.maxSamples || 0);

      let renderTarget: THREE.WebGLRenderTarget;
      if (this.quality === 'high') {
        const supportsHalfFloat =
          isWebGL2 && this.renderer.extensions.has('EXT_color_buffer_float');
        const samples = isWebGL2 ? Math.min(2, maxSamples) : 0;
        renderTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
          type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
          samples,
        });
      } else {
        // Medium / Low: zero MSAA, lightweight UnsignedByte render target
        renderTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
          type: THREE.UnsignedByteType,
          samples: 0,
        });
      }

      const composer = new EffectComposer(this.renderer, renderTarget);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);

      const renderPass = new RenderPass(this.scene, this.camera);
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(bloomW, bloomH),
        DEFAULT_BLOOM_STRENGTH,
        DEFAULT_BLOOM_RADIUS,
        DEFAULT_BLOOM_THRESHOLD,
      );
      const outputPass = new OutputPass();

      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);

      // Re-apply scaled bloom resolution after addPass (EffectComposer.addPass resets passes to full res)
      bloomPass.setSize(bloomW, bloomH);

      this.composer = composer;
      this.renderPass = renderPass;
      this.bloomPass = bloomPass;
      this.outputPass = outputPass;
      this.applyNightIntensityToPass();
    } catch {
      // Graceful fallback for headless / constrained WebGL contexts
      this.cleanupComposerResources();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.disposed) {
      return;
    }
    if (!enabled) {
      this.cleanupComposerResources();
    } else if (!this.composer) {
      this.initComposer();
    }
  }

  public setQuality(quality: GraphicsQuality): void {
    if (this.quality === quality) {
      return;
    }
    this.quality = quality;
    if (!this.disposed && this.enabled && this.composer) {
      this.cleanupComposerResources();
      this.initComposer();
    }
  }

  /**
   * Modulates bloom parameters smoothly across Day (0) -> Sunset (~0.5) -> Night (1).
   * Strength ramps 0.32 -> 0.52 and threshold lowers 0.94 -> 0.86 so night lights pop.
   */
  public setNightIntensity(factor: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(factor) ? factor : 0));
    this.nightIntensity = clamped;
    this.applyNightIntensityToPass();
  }

  public resize(width: number, height: number): void {
    if (this.disposed || !this.composer) {
      return;
    }
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const bloomScale = this.getBloomResolutionScale();
    try {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(safeW, safeH);
      // Keep bloom pass at reduced resolution for high performance
      if (this.bloomPass) {
        this.bloomPass.setSize(
          Math.max(1, Math.floor(safeW * bloomScale)),
          Math.max(1, Math.floor(safeH * bloomScale)),
        );
      }
    } catch {
      this.cleanupComposerResources();
    }
  }

  public render(): void {
    if (this.disposed) {
      return;
    }
    if (this.enabled && this.composer) {
      try {
        this.composer.render();
        return;
      } catch {
        // If WebGL post-fx fails at runtime, fall back permanently to direct rendering
        this.cleanupComposerResources();
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.disposed = true;
    this.cleanupComposerResources();
  }

  private cleanupComposerResources(): void {
    try {
      this.bloomPass?.dispose();
    } catch {
      // ignore disposal errors on lost context
    }
    try {
      this.renderPass?.dispose();
    } catch {
      // ignore
    }
    try {
      this.outputPass?.dispose();
    } catch {
      // ignore
    }
    try {
      this.composer?.dispose();
    } catch {
      // ignore
    }
    this.bloomPass = null;
    this.renderPass = null;
    this.outputPass = null;
    this.composer = null;
  }
}
