// Motion for the phone app. The website uses anime.js, which animates web pages; a phone screen has no web page
// to animate, so the same ideas are built here on React Native's own animation engine: a wireframe globe turning
// in 3D perspective, cards that lift into place, numbers that count up. Entrances move and never fade.
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, View, type ViewStyle } from "react-native";
import { useTheme } from "./theme";

const native = Platform.OS !== "web";
const RAD = Math.PI / 180;

// Read once at start and kept current, so every animation can check it without waiting.
let reduceMotion = false;
void AccessibilityInfo.isReduceMotionEnabled().then((on) => { reduceMotion = on; }).catch(() => undefined);
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => { reduceMotion = on; });

function useLoop(duration: number) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const run = Animated.loop(Animated.timing(v, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: native }));
    run.start();
    return () => run.stop();
  }, [v, duration]);
  return v;
}

/** Goes from 0 to 1 and back for ever, easing at each end. */
function useSway(duration: number) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const leg = (toValue: number) => Animated.timing(v, { toValue, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: native });
    const run = Animated.loop(Animated.sequence([leg(1), leg(0)]));
    run.start();
    return () => run.stop();
  }, [v, duration]);
  return v;
}

const turn = (v: Animated.Value, from = 0, direction = 1) =>
  v.interpolate({ inputRange: [0, 1], outputRange: [`${from}deg`, `${from + 360 * direction}deg`] });

const between = (v: Animated.Value, from: number | string, to: number | string) =>
  v.interpolate({ inputRange: [0, 1], outputRange: [from, to] as unknown as number[] });

/**
 * A wireframe globe with two satellites, in real 3D: meridians turn about the axis, parallels lie flat across
 * it, and each satellite rides an orbit tilted towards the viewer. The whole piece sways slowly.
 */
export function Armillary({ size = 200 }: { size?: number }) {
  const { c } = useTheme();
  const spin = useLoop(16000);
  const orbitA = useLoop(6400);
  const orbitB = useLoop(9800);
  const sway = useSway(4600);
  const R = size * 0.29;
  const globe = R * 2;
  const tilt = 16;
  const centred = (d: number): ViewStyle => ({ position: "absolute", width: d, height: d, borderRadius: d / 2, left: (size - d) / 2, top: (size - d) / 2 });

  const orbit = (d: number, tiltX: string, tiltY: string, value: Animated.Value, colour: string, direction: number) => (
    <Animated.View style={[centred(d), { borderWidth: 1, borderColor: colour + "88", transform: [{ perspective: 900 }, { rotateY: tiltY }, { rotateX: tiltX }, { rotateZ: turn(value, 0, direction) }] }]}>
      <View style={{ position: "absolute", left: d / 2 - 9, top: -9, width: 16, height: 16, borderRadius: 8, backgroundColor: colour + "44", alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colour }} />
      </View>
    </Animated.View>
  );

  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      style={{ width: size, height: size, transform: [{ perspective: 900 }, { rotateX: between(sway, "-9deg", "9deg") }, { rotateY: between(sway, "12deg", "-12deg") }] }}>
      {/* Glow, then the lit body of the sphere. */}
      <View style={[centred(globe), { boxShadow: `0 0 ${size * 0.2}px ${size * 0.05}px ${c.brand}55, 0 0 ${size * 0.42}px ${size * 0.12}px ${c.accent}33` }]} />
      <View style={[centred(globe), { backgroundColor: c.brandSoft, overflow: "hidden" }]}>
        <View style={{ position: "absolute", width: globe * 0.95, height: globe * 0.95, borderRadius: globe, left: -globe * 0.2, top: -globe * 0.24, backgroundColor: c.brand, opacity: 0.24 }} />
        <View style={{ position: "absolute", width: globe * 0.45, height: globe * 0.45, borderRadius: globe, left: globe * 0.08, top: globe * 0.04, backgroundColor: "#ffffff", opacity: 0.1 }} />
      </View>
      {[0, 45, 90, 135].map((a) => (
        <Animated.View key={a} style={[centred(globe), { borderWidth: 1, borderColor: c.brand + "aa", transform: [{ perspective: 900 }, { rotateX: `${-tilt}deg` }, { rotateY: turn(spin, a) }] }]} />
      ))}
      {[-48, -24, 0, 24, 48].map((lat) => (
        <View key={lat} style={[centred(globe * Math.cos(lat * RAD)), {
          borderWidth: 1, borderColor: c.brand + "77",
          transform: [{ translateY: -R * Math.sin(lat * RAD) * Math.cos(tilt * RAD) }, { perspective: 900 }, { rotateX: `${90 - tilt}deg` }],
        }]} />
      ))}
      {orbit(size * 0.84, "66deg", "20deg", orbitA, c.accent, 1)}
      {orbit(size * 0.98, "74deg", "-36deg", orbitB, c.brand, -1)}
    </Animated.View>
  );
}

// Elements that mount together arrive one after another.
let burst = 0;
let burstAt = 0;
function nextDelay() {
  const now = Date.now();
  if (now - burstAt > 320) burst = 0;
  burstAt = now;
  return Math.min(burst++ * 65, 520);
}

/** A transform that lifts an element into place when it first appears. With `flip` it also tips up from flat. */
export function useRise(flip = false) {
  const v = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    Animated.spring(v, { toValue: 1, delay: nextDelay(), friction: 8, tension: 55, useNativeDriver: native }).start();
  }, [v]);
  return {
    transform: [
      { perspective: 800 },
      { translateY: between(v, 24, 0) },
      { scale: between(v, 0.95, 1) },
      ...(flip ? [{ rotateX: between(v, "32deg", "0deg") }] : []),
    ],
  };
}

/** A scale that dips while a button is held and springs back when it is let go. */
export function usePress() {
  const scale = useRef(new Animated.Value(1)).current;
  const to = (toValue: number) => () => {
    Animated.spring(scale, { toValue, friction: 5, tension: 220, useNativeDriver: native }).start();
  };
  return { scale, onPressIn: to(0.96), onPressOut: to(1) };
}

/** Grows from the left once, for the rule under a title. */
export function useGrow() {
  const v = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    Animated.timing(v, { toValue: 1, duration: 800, delay: 120, easing: Easing.out(Easing.exp), useNativeDriver: native }).start();
  }, [v]);
  return v;
}

/** A needle that swings and settles, for the compass in the logo. */
export function useNeedle() {
  const v = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    Animated.spring(v, { toValue: 1, friction: 3.2, tension: 26, useNativeDriver: native }).start();
  }, [v]);
  return between(v, "-150deg", "0deg");
}

const NUMBER = /^([^\d]*)([\d,]*\d(?:\.\d+)?)([^\d]*)$/;

/** Counts a headline figure up to its value. Text that is not a plain number is returned unchanged. */
export function useCountUp(text: string) {
  const parts = text.match(NUMBER);
  const before = useRef(0);
  const format = (n: number) => {
    if (!parts) return text;
    const decimals = (parts[2].split(".")[1] ?? "").length;
    const body = parts[2].includes(",")
      ? new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n)
      : n.toFixed(decimals);
    return parts[1] + body + parts[3];
  };
  const [shown, setShown] = useState(() => (parts && !reduceMotion ? format(0) : text));
  useEffect(() => {
    if (!parts || reduceMotion) return setShown(text);
    const target = Number(parts[2].replace(/,/g, ""));
    const from = before.current;
    before.current = target;
    if (from === target) return setShown(text);
    const v = new Animated.Value(0);
    v.addListener(({ value }) => setShown(format(from + (target - from) * value)));
    Animated.timing(v, { toValue: 1, duration: 1000, easing: Easing.out(Easing.exp), useNativeDriver: false })
      .start(({ finished }) => { if (finished) setShown(text); });
    return () => {
      v.stopAnimation();
      v.removeAllListeners();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return shown;
}

/** Three soft lights that drift behind a screen, so it is never one flat colour. */
export function Lights() {
  const { c } = useTheme();
  const drift = useSway(11000);
  // A point with a wide blurred shadow: a true soft glow, with no hard edge to see.
  const light = (colour: string, d: number, at: ViewStyle, dx: number, dy: number, strength: string) => (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", width: 2, height: 2, borderRadius: 1 }, at,
      { boxShadow: `0 0 ${d * 0.5}px ${d * 0.28}px ${colour}${strength}`, transform: [{ translateX: between(drift, 0, dx) }, { translateY: between(drift, 0, dy) }] }]} />
  );
  return (
    <>
      {light(c.brand, 340, { top: 10, right: 10 }, -36, 44, "30")}
      {light(c.accent, 380, { bottom: 0, left: 0 }, 44, -36, "2b")}
      {light(c.glow, 220, { top: "46%", right: -30 }, -24, -50, "1c")}
    </>
  );
}
