// Motion for the phone app, on React Native's own animation engine: ledger rules that ink in from the left,
// sheets that settle into place, numbers that count up. Entrances move and never fade.
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, View } from "react-native";
import { useTheme } from "./theme";

const native = Platform.OS !== "web";

// Read once at start and kept current, so every animation can check it without waiting.
let reduceMotion = false;
void AccessibilityInfo.isReduceMotionEnabled().then((on) => { reduceMotion = on; }).catch(() => undefined);
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => { reduceMotion = on; });

const between = (v: Animated.Value, from: number | string, to: number | string) =>
  v.interpolate({ inputRange: [0, 1], outputRange: [from, to] as unknown as number[] });

/**
 * The ledger mark: a bound page whose rules ink in from the left, one after another, and then rest. Used as the
 * opening artwork and, smaller, while a screen loads (where the rules keep re-inking).
 */
export function Ledger({ size = 200, looping = false }: { size?: number; looping?: boolean }) {
  const { c } = useTheme();
  const v = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    const ink = Animated.timing(v, { toValue: 1, duration: 1400, easing: Easing.out(Easing.exp), useNativeDriver: native });
    if (!looping) {
      ink.start();
      return;
    }
    const run = Animated.loop(Animated.sequence([ink, Animated.delay(500), Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: native })]));
    run.start();
    return () => run.stop();
  }, [v, looping]);
  const w = size;
  const h = size * 0.74;
  const spine = w * 0.11;
  const rows = 5;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      style={{ width: w, height: h, borderRadius: 4, backgroundColor: c.cloth, flexDirection: "row", overflow: "hidden", boxShadow: `0 ${size * 0.06}px ${size * 0.12}px ${c.shadow}` }}>
      <View style={{ width: spine, backgroundColor: c.clothDeep, alignItems: "center" }}>
        <View style={{ position: "absolute", top: 6, bottom: 6, width: 0, borderLeftWidth: 1.5, borderStyle: "dashed", borderColor: c.thread }} />
      </View>
      <View style={{ flex: 1, margin: size * 0.045, marginLeft: size * 0.03, backgroundColor: c.surface, borderRadius: 2, paddingHorizontal: w * 0.07, justifyContent: "space-evenly" }}>
        {Array.from({ length: rows }, (_, i) => {
          const start = i / (rows + 1);
          const scale = v.interpolate({ inputRange: [start, Math.min(1, start + 0.45)], outputRange: [0, 1], extrapolate: "clamp" });
          const last = i === rows - 1;
          return (
            <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: w * 0.05 }}>
              <Animated.View style={{ flex: 1, height: last ? 3 : 2, backgroundColor: last ? c.rule : c.ink, opacity: last ? 0.9 : 0.75 - i * 0.08,
                transformOrigin: "left", transform: [{ scaleX: scale }] }} />
              <Animated.View style={{ width: w * (0.12 + (i % 2) * 0.05), height: last ? 3 : 2, backgroundColor: last ? c.rule : c.ink3,
                transformOrigin: "left", transform: [{ scaleX: scale }] }} />
            </View>
          );
        })}
      </View>
    </View>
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

/** A transform that settles an element into place when it first appears. `flip` is kept for older callers. */
export function useRise(_flip = false) {
  const v = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion) return;
    Animated.spring(v, { toValue: 1, delay: nextDelay(), friction: 8, tension: 55, useNativeDriver: native }).start();
  }, [v]);
  return {
    transform: [
      { translateY: between(v, 24, 0) },
      { scale: between(v, 0.95, 1) },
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

/** The ruled page behind every screen: faint horizontal rules and the ledger's double red margin rule. */
export function Ruling() {
  const { c } = useTheme();
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, overflow: "hidden" }}>
      {Array.from({ length: 64 }, (_, i) => (
        <View key={i} style={{ position: "absolute", left: 0, right: 0, top: 31 + i * 32, height: 1, backgroundColor: c.ruling }} />
      ))}
      <View style={{ position: "absolute", top: 0, bottom: 0, left: 3, width: 4, borderLeftWidth: 1, borderRightWidth: 1, borderColor: c.ruleSoft }} />
    </View>
  );
}
