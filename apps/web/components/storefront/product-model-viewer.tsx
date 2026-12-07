"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import {
  Box3,
  DirectionalLight,
  HemisphereLight,
  LoadingManager,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Sphere,
  Spherical,
  Texture,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import styles from "./product-model-viewer.module.css";

type ViewAction = "left" | "right" | "up" | "down" | "zoomIn" | "zoomOut" | "reset";
type UpAxis = "y" | "z";
type ViewerStatus = { src: string; upAxis: UpAxis; state: "ready" | "error" };
const keyboardActions: Readonly<Record<string, ViewAction | undefined>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  "+": "zoomIn",
  "-": "zoomOut",
  Home: "reset",
};
const viewButtons = [
  { action: "left", label: "Tourner à gauche", Icon: ChevronLeft },
  { action: "right", label: "Tourner à droite", Icon: ChevronRight },
  { action: "zoomOut", label: "Dézoomer", Icon: ZoomOut },
  { action: "zoomIn", label: "Zoomer", Icon: ZoomIn },
  { action: "reset", label: "Revenir à la vue initiale", Icon: RotateCcw },
] as const;

function disposeModel(model: Object3D) {
  const resources = new Set<{ dispose(): void }>();
  const images = new Set<ImageBitmap>();
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    resources.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (!(value instanceof Texture)) continue;
        resources.add(value);
        if (typeof ImageBitmap !== "undefined" && value.source.data instanceof ImageBitmap) {
          images.add(value.source.data);
        }
      }
    }
  });
  resources.forEach((resource) => resource.dispose());
  images.forEach((image) => image.close());
}

function prepareModel(gltf: GLTF, upAxis: UpAxis) {
  const original = gltf.scene;
  if (upAxis === "z") original.rotateX(-Math.PI / 2);
  const meshes: Mesh[] = [];
  original.traverse((object) => {
    if (object instanceof Mesh) meshes.push(object);
  });
  const defaultMaterials = !gltf.parser.json.materials?.length;
  const mergeable = meshes.length > 1 && defaultMaterials && !gltf.animations.length && meshes.every(
    (mesh) => mesh.type === "Mesh" && mesh.geometry.hasAttribute("color") &&
      !Object.keys(mesh.geometry.morphAttributes).length,
  );
  if (!mergeable) return original;

  // Giggi has over a thousand small vertex-colored pieces. Batch their static geometry for mobile.
  original.updateMatrixWorld(true);
  const parts = meshes.map((mesh) => mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
  const merged = mergeGeometries(parts);
  parts.forEach((geometry) => geometry.dispose());
  if (!merged) return original;

  if (!merged.hasAttribute("normal")) merged.computeVertexNormals();
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0 });
  return new Mesh(merged, material);
}

export function ProductModelViewer({
  src,
  name,
  upAxis = "y",
  onFallback,
}: {
  src: string;
  name: string;
  upAxis?: UpAxis;
  onFallback?: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const changeView = useRef<((action: ViewAction) => void) | null>(null);
  const [status, setStatus] = useState<ViewerStatus>();
  const helpId = useId();
  const state = status?.src === src && status.upAxis === upAxis ? status.state : "loading";

  useEffect(() => {
    const region = viewport.current;
    const host = surface.current;
    if (!region || !host) return;
    const abort = new AbortController();
    const cleanups: Array<() => void> = [];

    function cleanup() {
      changeView.current = null;
      for (const release of cleanups.splice(0).reverse()) release();
    }
    function fail() {
      cleanup();
      setStatus({ src, upAxis, state: "error" });
    }

    async function load(region: HTMLDivElement, host: HTMLDivElement) {
      const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
      const canvas = renderer.domElement;
      cleanups.push(() => {
        canvas.remove();
        renderer.dispose();
        renderer.forceContextLoss();
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));

      const url = new URL(src, window.location.href);
      if (url.origin !== window.location.origin) throw new Error("Le modèle doit être hébergé par la boutique.");
      const response = await fetch(url, { signal: abort.signal, redirect: "error" });
      if (!response.ok) throw new Error("Modèle introuvable.");
      const bytes = await response.arrayBuffer();
      const manager = new LoadingManager();
      manager.setURLModifier((assetUrl) => {
        if (assetUrl.startsWith("blob:") || assetUrl.startsWith("data:")) return assetUrl;
        throw new Error("Le modèle doit inclure toutes ses ressources.");
      });
      const gltf = await new GLTFLoader(manager).parseAsync(bytes, "");
      if (abort.signal.aborted) {
        disposeModel(gltf.scene);
        return;
      }

      let model: Object3D = gltf.scene;
      cleanups.push(() => disposeModel(model));
      const prepared = prepareModel(gltf, upAxis);
      if (prepared !== model) disposeModel(model);
      model = prepared;
      const { center, radius } = new Box3().setFromObject(model, true).getBoundingSphere(new Sphere());
      if (!(radius > 0 && Number.isFinite(radius) && center.toArray().every(Number.isFinite))) {
        throw new Error("Le modèle ne contient aucune géométrie affichable.");
      }
      const scene = new Scene();
      const keyLight = new DirectionalLight(0xffffff, 2.15);
      keyLight.position.set(-3, 5, 4);
      const fillLight = new DirectionalLight(0xffffff, 0.85);
      fillLight.position.set(4, 3, -4);
      scene.add(model, new HemisphereLight(0xffffff, 0xd2d2d2, 1.55), keyLight, fillLight);

      const camera = new PerspectiveCamera(35, 1, radius * 0.025, radius * 24);
      const controls = new OrbitControls(camera, canvas);
      controls.target.copy(center);
      controls.enablePan = false;
      controls.rotateSpeed = 0.7;
      controls.minDistance = radius * 1.15;
      controls.maxDistance = radius * 8;
      controls.minPolarAngle = 0.13;
      controls.maxPolarAngle = Math.PI - 0.13;
      cleanups.push(() => controls.dispose());

      const openingAngle = new Vector3(4.7, 4.3, 6).normalize();
      function reset() {
        const vertical = MathUtils.degToRad(camera.fov / 2);
        const limitingAngle = Math.atan(Math.tan(vertical) * Math.min(camera.aspect, 1));
        const distance = Math.min(radius * 1.02 / Math.sin(limitingAngle), controls.maxDistance);
        camera.position.copy(center).addScaledVector(openingAngle, distance);
        controls.update();
      }
      function render() {
        renderer.render(scene, camera);
      }
      function resize() {
        const { clientWidth: width, clientHeight: height } = host;
        if (!width || !height) return;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height, false);
        render();
      }

      host.appendChild(canvas);
      resize();
      reset();
      render();
      controls.addEventListener("change", render);
      const observer = new ResizeObserver(resize);
      observer.observe(host);
      cleanups.push(() => observer.disconnect());

      const wheelOutsideFocus = (event: WheelEvent) => {
        if (document.activeElement !== region) event.stopImmediatePropagation();
      };
      const focusWithMouse = (event: PointerEvent) => {
        if (event.pointerType === "mouse") region.focus({ preventScroll: true });
      };
      canvas.addEventListener("wheel", wheelOutsideFocus, true);
      canvas.addEventListener("pointerdown", focusWithMouse);
      canvas.addEventListener("webglcontextlost", fail);
      cleanups.push(() => {
        canvas.removeEventListener("wheel", wheelOutsideFocus, true);
        canvas.removeEventListener("pointerdown", focusWithMouse);
        canvas.removeEventListener("webglcontextlost", fail);
      });

      const direction = new Vector3();
      const orbit = new Spherical();
      changeView.current = (action) => {
        if (action === "reset") return reset();
        orbit.setFromVector3(direction.copy(camera.position).sub(center));
        const step = Math.PI / 12;
        if (action === "left") orbit.theta -= step;
        if (action === "right") orbit.theta += step;
        if (action === "up") orbit.phi -= step;
        if (action === "down") orbit.phi += step;
        if (action === "zoomIn") orbit.radius *= 0.83;
        if (action === "zoomOut") orbit.radius /= 0.83;
        orbit.phi = MathUtils.clamp(orbit.phi, controls.minPolarAngle, controls.maxPolarAngle);
        orbit.radius = MathUtils.clamp(orbit.radius, controls.minDistance, controls.maxDistance);
        camera.position.setFromSpherical(orbit).add(center);
        controls.update();
      };
      setStatus({ src, upAxis, state: "ready" });
    }

    void load(region, host).catch(() => {
      if (!abort.signal.aborted) fail();
    });
    return () => {
      abort.abort();
      cleanup();
    };
  }, [src, upAxis]);

  return (
    <figure className={styles.viewer}>
      <div
        ref={viewport}
        className={styles.viewport}
        role="region"
        aria-label={`Modèle 3D de ${name}`}
        aria-describedby={state === "ready" ? helpId : undefined}
        aria-busy={state === "loading"}
        tabIndex={state === "ready" ? 0 : undefined}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          const action = keyboardActions[event.key];
          if (!action) return;
          event.preventDefault();
          changeView.current?.(action);
        }}
      >
        <div ref={surface} className={styles.surface} aria-hidden="true" />
        {state === "loading" && <p className={styles.message} role="status">Chargement du modèle 3D…</p>}
        {state === "error" && (
          <div className={styles.message}>
            <p role="status">La vue 3D est indisponible.</p>
            {onFallback && <button type="button" onClick={onFallback}>Voir les photos</button>}
          </div>
        )}
      </div>
      {state === "ready" && (
        <figcaption className={styles.caption}>
          <p id={helpId}>
            Glissez pour tourner. Pincez ou utilisez les commandes pour zoomer.
            <span className="store-sr-only"> Au clavier, utilisez les flèches, les touches plus et moins ou la touche Début.</span>
          </p>
          <div className={styles.controls} role="group" aria-label="Commandes de la vue 3D">
            {viewButtons.map(({ action, label, Icon }) => (
              <button key={action} type="button" aria-label={label} title={label} onClick={() => changeView.current?.(action)}>
                <Icon size={19} aria-hidden="true" />
              </button>
            ))}
          </div>
        </figcaption>
      )}
    </figure>
  );
}
