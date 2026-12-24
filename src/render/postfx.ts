import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const DEFAULT_BLOOM_THRESHOLD = 0.92;
const DEFAULT_BLOOM_STRENGTH = 0.34;
const DEFAULT_BLOOM_RADIUS = 0.4;

/**
 * Selective half-resolution HDR bloom pipeline built on Three.js EffectComposer.
 * Only bright emissive elements (headlights, roof beacons, police lightbars, turbo flames,
 * BBQ fireballs, lit night windows, glowing hospital cross) exceed the high threshold.
 * Falls back transparently to direct renderer.render(scene, camera) if disabled or if
 * WebGL render targets are unavailable (e.g. headless test environments).
 */
export class PostFxPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private enabled = true;
  private disposed = false;

  public constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    this.initComposer();
  }

  private initComposer(): void {
    try {
      const size = this.renderer.getSize(new THREE.Vector2());
      const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 720;
      const width = Math.max(1, Math.floor(size.width || fallbackW));
      const height = Math.max(1, Math.floor(size.height || fallbackH));

      const pixelRatio = this.renderer.getPixelRatio();
      const halfW = Math.max(
        1,
        Math.floor((typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : width) * 0.5),
      );
      const halfH = Math.max(
        1,
        Math.floor((typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : height) * 0.5),
      );

      // Use MSAA HalfFloat render target when WebGL2 + EXT_color_buffer_float are supported
      // so edges remain crisp when post-processing is active.
      const canMsaaHalfFloat =
        this.renderer.capabilities.isWebGL2 &&
        this.renderer.capabilities.maxSamples > 0 &&
        this.renderer.extensions.has('EXT_color_buffer_float');

      let composer: EffectComposer;
      if (canMsaaHalfFloat) {
        const renderTarget = new THREE.WebGLRenderTarget(
          Math.max(1, Math.floor(width * pixelRatio)),
          Math.max(1, Math.floor(height * pixelRatio)),
          {
            type: THREE.HalfFloatType,
            samples: Math.min(4, this.renderer.capabilities.maxSamples),
          },
        );
        composer = new EffectComposer(this.renderer, renderTarget);
        composer.setPixelRatio(pixelRatio);
        composer.setSize(width, height);
      } else {
        composer = new EffectComposer(this.renderer);
        composer.setPixelRatio(pixelRatio);
        composer.setSize(width, height);
      }

      const renderPass = new RenderPass(this.scene, this.camera);
      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(halfW, halfH),
        DEFAULT_BLOOM_STRENGTH,
        DEFAULT_BLOOM_RADIUS,
        DEFAULT_BLOOM_THRESHOLD,
      );
      const outputPass = new OutputPass();

      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);

      // Re-apply half-res size after addPass (EffectComposer.addPass scales passes to full res)
      bloomPass.setSize(halfW, halfH);

      this.composer = composer;
      this.renderPass = renderPass;
      this.bloomPass = bloomPass;
      this.outputPass = outputPass;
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
  }

  /**
   * Modulates bloom parameters smoothly across Day (0) -> Sunset (~0.5) -> Night (1).
   * Strength ramps 0.32 -> 0.52 and threshold lowers 0.94 -> 0.86 so night lights pop.
   */
  public setNightIntensity(factor: number): void {
    if (!this.bloomPass) {
      return;
    }
    const clamped = Math.max(0, Math.min(1, Number.isFinite(factor) ? factor : 0));
    this.bloomPass.strength = 0.32 + clamped * 0.2;
    this.bloomPass.threshold = 0.94 - clamped * 0.08;
  }

  public resize(width: number, height: number): void {
    if (this.disposed || !this.composer) {
      return;
    }
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    try {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(safeW, safeH);
      // Keep bloom pass at crisp half resolution for high performance
      if (this.bloomPass) {
        this.bloomPass.setSize(
          Math.max(1, Math.floor(safeW * 0.5)),
          Math.max(1, Math.floor(safeH * 0.5)),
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
