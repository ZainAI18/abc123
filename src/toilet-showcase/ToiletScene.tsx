import { memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import type { ThreeEvent } from "@react-three/fiber";
import { ContactShadows, Environment, OrbitControls, PerspectiveCamera, Sparkles, useGLTF } from "@react-three/drei";
import gsap from "gsap";
import * as THREE from "three";

const BODY_PATH = "/models/toilet-showcase/toilet-body.glb";
const SEAT_RING_PATH = "/models/toilet-showcase/seat-ring.glb";
const COVER_PATH = "/models/toilet-showcase/cover.glb";

type InteractionState = {
  hovered: boolean;
  pulse: number;
  floorGlow: number;
  spotlightBoost: number;
};

type PreparedModel = {
  scene: THREE.Group;
  box: THREE.Box3;
  size: THREE.Vector3;
  center: THREE.Vector3;
};

function prepareScene(scene: THREE.Group) {
  const clone = scene.clone(true);
  clone.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;

    object.castShadow = true;
    object.receiveShadow = true;

    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const clonedMaterials = materials.map((material) => {
      const cloned = material.clone();

      if ("roughness" in cloned && typeof cloned.roughness === "number") {
        cloned.roughness = Math.max(cloned.roughness, 0.36);
      }

      if ("metalness" in cloned && typeof cloned.metalness === "number") {
        cloned.metalness = Math.min(Math.max(cloned.metalness, 0.12), 0.55);
      }

      if ("envMapIntensity" in cloned && typeof cloned.envMapIntensity === "number") {
        cloned.envMapIntensity = 0.92;
      }

      return cloned;
    });

    object.material = Array.isArray(object.material) ? clonedMaterials : clonedMaterials[0];
  });

  const box = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();

  box.getSize(size);
  box.getCenter(center);

  return { scene: clone, box, size, center };
}

function getPartScale(part: PreparedModel, body: PreparedModel, widthRatio: number, depthRatio: number) {
  const widthScale = part.size.x > 0 ? (body.size.x * widthRatio) / part.size.x : 1;
  const depthScale = part.size.z > 0 ? (body.size.z * depthRatio) / part.size.z : 1;

  return Math.min(widthScale, depthScale, 1);
}

function LuxuryParticles() {
  const particles = useMemo(() => {
    const count = 58;
    const positions = new Float32Array(count * 3);

    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 0.85 + Math.random() * 1.7;
      positions[index * 3] = Math.cos(angle) * radius;
      positions[index * 3 + 1] = 0.18 + Math.random() * 1.65;
      positions[index * 3 + 2] = Math.sin(angle) * radius - 0.2;
    }

    return positions;
  }, []);

  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[particles, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.008} color="#f2f2f2" transparent opacity={0.24} depthWrite={false} />
    </points>
  );
}

function ModelLoadingFallback() {
  const ringRef = useRef<THREE.Mesh>(null);

  useFrame((_, delta) => {
    if (!ringRef.current) return;
    ringRef.current.rotation.z += delta * 0.75;
  });

  return (
    <group position={[0, 0.42, 0]}>
      <mesh ref={ringRef} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.28, 0.006, 12, 96]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.52} />
      </mesh>
    </group>
  );
}

function ToiletSystem({ interactionRef }: { interactionRef: RefObject<InteractionState> }) {
  const bodyGltf = useGLTF(BODY_PATH);
  const seatGltf = useGLTF(SEAT_RING_PATH);
  const coverGltf = useGLTF(COVER_PATH);
  const bodyRef = useRef<THREE.Group>(null);
  const seatRef = useRef<THREE.Group>(null);
  const coverRef = useRef<THREE.Group>(null);
  const explodedGroupRef = useRef<THREE.Group>(null);
  const highlightRef = useRef<THREE.Mesh>(null);

  const { body, seat, cover, seatScale, coverScale, bodyOffset, seatOffset, coverOffset } = useMemo(() => {
    const preparedBody = prepareScene(bodyGltf.scene);
    const preparedSeat = prepareScene(seatGltf.scene);
    const preparedCover = prepareScene(coverGltf.scene);

    const bodyTop = preparedBody.box.max.y;
    const fittedSeatScale = getPartScale(preparedSeat, preparedBody, 0.98, 0.88);
    const fittedCoverScale = getPartScale(preparedCover, preparedBody, 0.96, 0.9);

    const bodyCorrection = new THREE.Vector3(-preparedBody.center.x, -preparedBody.box.min.y, -preparedBody.center.z);
    const seatCorrection = new THREE.Vector3(
      -preparedSeat.center.x,
      bodyTop - 0.355 - preparedSeat.box.min.y * fittedSeatScale - 0.006,
      -preparedSeat.center.z,
    );
    const coverCorrection = new THREE.Vector3(
      -preparedCover.center.x,
      bodyTop - 0.385 - preparedCover.box.min.y * fittedCoverScale + 0.022,
      -preparedCover.center.z,
    );

    return {
      body: preparedBody.scene,
      seat: preparedSeat.scene,
      cover: preparedCover.scene,
      seatScale: fittedSeatScale,
      coverScale: fittedCoverScale,
      bodyOffset: bodyCorrection,
      seatOffset: seatCorrection,
      coverOffset: coverCorrection,
    };
  }, [bodyGltf.scene, coverGltf.scene, seatGltf.scene]);

  const setHovered = (hovered: boolean) => {
    if (!interactionRef.current) return;

    interactionRef.current.hovered = hovered;
    gsap.to(interactionRef.current, {
      spotlightBoost: hovered ? 1 : 0,
      floorGlow: hovered ? 1 : 0,
      duration: 0.45,
      ease: "power2.out",
    });
  };

  const pulseHighlight = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    if (!interactionRef.current) return;

    gsap.fromTo(
      interactionRef.current,
      { pulse: 1 },
      {
        pulse: 0,
        duration: 0.85,
        ease: "power3.out",
        overwrite: true,
      },
    );
  };

  useFrame(() => {
    const pulse = interactionRef.current?.pulse ?? 0;
    if (!highlightRef.current) return;

    highlightRef.current.visible = pulse > 0.01;
    highlightRef.current.scale.setScalar(1 + pulse * 0.55);
    const material = highlightRef.current.material as THREE.MeshBasicMaterial;
    material.opacity = pulse * 0.18;
  });

  return (
    <group
      name="ToiletSystem"
      ref={explodedGroupRef}
      scale={2.4}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onClick={pulseHighlight}
    >
      <group name="ToiletBody" ref={bodyRef} position={[0, 0, 0]} rotation={[0, 0, 0]} scale={[1, 1, 1]}>
        <primitive object={body} position={bodyOffset} />
      </group>
      <group name="SeatRing" ref={seatRef} position={[0, 0.355, 0]} rotation={[0, 0, 0]} scale={[1, 1, 1]}>
        <primitive object={seat} position={seatOffset} scale={seatScale} />
      </group>
      <group name="Cover" ref={coverRef} position={[0, 0.385, 0]} rotation={[0, 0, 0]} scale={[1, 1, 1]}>
        <primitive object={cover} position={coverOffset} scale={coverScale} />
      </group>
      <mesh ref={highlightRef} position={[0, 0.55, 0]} visible={false}>
        <sphereGeometry args={[0.42, 48, 24]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

const MemoizedToiletSystem = memo(ToiletSystem);

function ShowroomExperience() {
  const spotlightRef = useRef<THREE.SpotLight>(null);
  const floorMaterialRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const interactionRef = useRef<InteractionState>({
    hovered: false,
    pulse: 0,
    floorGlow: 0,
    spotlightBoost: 0,
  });

  useFrame((_, delta) => {
    const interaction = interactionRef.current;

    if (spotlightRef.current) {
      const target = 7.2 + interaction.spotlightBoost * 1.15 + interaction.pulse * 1.7;
      spotlightRef.current.intensity = THREE.MathUtils.damp(spotlightRef.current.intensity, target, 8, delta);
    }

    if (floorMaterialRef.current) {
      floorMaterialRef.current.clearcoat = THREE.MathUtils.damp(
        floorMaterialRef.current.clearcoat,
        0.48 + interaction.floorGlow * 0.18,
        7,
        delta,
      );
      floorMaterialRef.current.opacity = THREE.MathUtils.damp(
        floorMaterialRef.current.opacity,
        0.58 + interaction.floorGlow * 0.1,
        7,
        delta,
      );
    }
  });

  return (
    <>
      <color attach="background" args={["#000000"]} />
      <fog attach="fog" args={["#020202", 2.9, 6.8]} />
      <PerspectiveCamera makeDefault fov={38} position={[0, 0.8, 2.2]} />
      <OrbitControls
        enableDamping
        dampingFactor={0.08}
        enableZoom={false}
        enablePan={false}
        autoRotate={false}
        target={[0, 0.4, 0]}
        minPolarAngle={Math.PI * 0.28}
        maxPolarAngle={Math.PI * 0.58}
        rotateSpeed={0.72}
      />
      <Environment preset="studio" environmentIntensity={0.22} />

      <ambientLight intensity={0.18} />
      <spotLight
        ref={spotlightRef}
        position={[0, 3.2, 1.1]}
        intensity={7.2}
        angle={0.38}
        penumbra={0.92}
        decay={1.15}
        color="#fffdfa"
        castShadow
      />
      <pointLight position={[-1.45, 1.15, 1.25]} intensity={0.42} color="#b9c7ff" />
      <pointLight position={[1.4, 0.7, -1.3]} intensity={0.28} color="#f0dfc1" />

      <group>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.014, 0]} receiveShadow>
          <circleGeometry args={[2.25, 144]} />
          <meshPhysicalMaterial
            ref={floorMaterialRef}
            color="#050505"
            roughness={0.38}
            metalness={0.18}
            clearcoat={0.48}
            clearcoatRoughness={0.22}
            transparent
            opacity={0.58}
          />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.012, 0]}>
          <ringGeometry args={[0.34, 1.28, 144]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.035} />
        </mesh>
        <ContactShadows position={[0, 0.002, 0]} opacity={0.35} scale={3.2} blur={2.5} far={1.2} color="#000000" />
      </group>

      <LuxuryParticles />
      <Sparkles count={18} scale={[1.5, 1.2, 1.5]} size={0.45} speed={0.12} opacity={0.16} color="#ffffff" position={[0, 0.65, 0]} />

      <Suspense fallback={<ModelLoadingFallback />}>
        <MemoizedToiletSystem interactionRef={interactionRef} />
      </Suspense>
    </>
  );
}

export default function ToiletScene() {
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const release = () => setIsDragging(false);

    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, []);

  return (
    <div className="toilet-canvas-shell">
      <Canvas
        shadows
        dpr={[1, 1.65]}
        gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
        onPointerDown={() => setIsDragging(true)}
        onPointerUp={() => setIsDragging(false)}
        className={isDragging ? "is-dragging" : ""}
      >
        <ShowroomExperience />
      </Canvas>
    </div>
  );
}

useGLTF.preload(BODY_PATH);
useGLTF.preload(SEAT_RING_PATH);
useGLTF.preload(COVER_PATH);
