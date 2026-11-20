// Shared building blocks for every screen. Styled from the theme so light and dark both work.
import { Ionicons } from "@expo/vector-icons";
import { useState, type ComponentProps, type ReactNode } from "react";
import {
  ActivityIndicator, Animated, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput,
  View, type TextInputProps, type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Armillary, Lights, useCountUp, useGrow, useNeedle, usePress, useRise } from "./motion";
import { useTheme } from "./theme";

export type IconName = ComponentProps<typeof Ionicons>["name"];

export const inr = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

export function inrShort(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1e7) return `₹${(value / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `₹${(value / 1e5).toFixed(2)} L`;
  return inr(value);
}

export const titleCase = (s: string) => {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** A scrolling page with safe-area padding, keyboard avoidance and optional pull-to-refresh. */
export function Screen({ children, refreshing, onRefresh, edges = ["top"] }: {
  children: ReactNode; refreshing?: boolean; onRefresh?: () => void; edges?: ("top" | "bottom")[];
}) {
  const { c } = useTheme();
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: c.bg, overflow: "hidden" }}>
      <Lights />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={styles.page}
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={c.brand} /> : undefined}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function H1({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  const { c } = useTheme();
  const grow = useGrow();
  return (
    <View style={{ marginBottom: 16 }}>
      <Text accessibilityRole="header" style={[styles.h1, { color: c.ink }]}>{children}</Text>
      <Animated.View style={{ flexDirection: "row", marginTop: 8, alignSelf: "flex-start", transformOrigin: "left", transform: [{ scaleX: grow }] }}>
        <View style={{ width: 28, height: 3, borderTopLeftRadius: 2, borderBottomLeftRadius: 2, backgroundColor: c.brand }} />
        <View style={{ width: 16, height: 3, borderTopRightRadius: 2, borderBottomRightRadius: 2, backgroundColor: c.accent }} />
      </Animated.View>
      {!!sub && <Text style={{ color: c.ink2, marginTop: 8, fontSize: 15, lineHeight: 21 }}>{sub}</Text>}
    </View>
  );
}

export function Body({ children, muted, small, style }: { children: ReactNode; muted?: boolean; small?: boolean; style?: object }) {
  const { c } = useTheme();
  return <Text style={[{ color: muted ? c.ink3 : c.ink2, fontSize: small ? 13 : 15, lineHeight: small ? 18 : 21 }, style]}>{children}</Text>;
}

export function Card({ title, icon, sub, right, children, tone, style }: {
  title?: string; icon?: IconName; sub?: string; right?: ReactNode; children?: ReactNode; tone?: "brand" | "critical" | "good"; style?: ViewStyle;
}) {
  const { c } = useTheme();
  const border = tone === "brand" ? c.brandLine : tone === "critical" ? c.critical : tone === "good" ? c.good : c.line;
  const rise = useRise();
  return (
    <Animated.View style={[styles.card, { backgroundColor: c.surface, borderColor: border, boxShadow: `0 10px 24px ${c.shadow}` }, style, rise]}>
      {/* A short lit edge along the top, so the card reads as raised. */}
      <View pointerEvents="none" style={{ position: "absolute", top: -1, left: 18, width: 64, height: 2, borderRadius: 1, backgroundColor: tone === "critical" ? c.critical : c.brand, opacity: 0.7 }} />
      {(title || right) && (
        <View style={styles.cardHead}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", flex: 1, gap: 10 }}>
            {icon && (
              <View style={[styles.iconTile, { backgroundColor: c.brandSoft, borderWidth: 1, borderColor: c.brandLine }]}>
                <Ionicons name={icon} size={16} color={c.brand} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              {!!title && <Text accessibilityRole="header" style={[styles.h2, { color: c.ink }]}>{title}</Text>}
              {!!sub && <Text style={{ color: c.ink3, fontSize: 13, marginTop: 2, lineHeight: 18 }}>{sub}</Text>}
            </View>
          </View>
          {right}
        </View>
      )}
      {children}
    </Animated.View>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({ label, onPress, busy, disabled, variant = "primary", icon, style }: {
  label: string; onPress: () => void; busy?: boolean; disabled?: boolean; variant?: Variant; icon?: IconName; style?: ViewStyle;
}) {
  const { c } = useTheme();
  const bg = { primary: c.brand, secondary: c.surface, ghost: "transparent", danger: c.criticalFill }[variant];
  const fg = { primary: c.brandInk, secondary: c.ink, ghost: c.ink2, danger: "#ffffff" }[variant];
  const off = disabled || busy;
  const press = usePress();
  // Spacing and sizing belong to the wrapper that scales; everything else styles the button itself.
  const { marginTop = 8, marginBottom, margin, marginVertical, marginHorizontal, marginLeft, marginRight, flex, flexGrow, flexShrink, alignSelf, width, ...own } = (StyleSheet.flatten(style) ?? {}) as ViewStyle;
  const outer = { marginTop, marginBottom, margin, marginVertical, marginHorizontal, marginLeft, marginRight, flex, flexGrow, flexShrink, alignSelf, width };
  return (
    <Animated.View style={[outer, { transform: [{ scale: press.scale }] }]}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: variant === "secondary" ? c.lineStrong : "transparent", borderWidth: variant === "secondary" ? 1 : 0 },
        variant === "primary" && !off && { boxShadow: `0 8px 20px ${c.brand}55` },
        pressed && { opacity: 0.9 },
        off && { opacity: 0.55 },
        own,
      ]}
    >
      {/* A lighter upper half gives the primary button a sheen without a gradient library. */}
      {variant === "primary" && <View pointerEvents="none" style={styles.sheen} />}
      {busy ? <ActivityIndicator color={fg} /> : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {icon && <Ionicons name={icon} size={18} color={fg} />}
          <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
        </View>
      )}
    </Pressable>
    </Animated.View>
  );
}

export function LinkText({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Text accessibilityRole="link" onPress={onPress} style={{ color: c.brand, fontWeight: "600" }} suppressHighlighting>{label}</Text>
  );
}

/** A labelled text box with an inline error, a hint, and an optional show/hide switch for passwords. */
export function Field({ label, error, hint, secure, style, ...input }: TextInputProps & {
  label: string; error?: string; hint?: string; secure?: boolean;
}) {
  const { c } = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: c.ink, fontWeight: "600", marginBottom: 6, fontSize: 14 }}>{label}</Text>
      <View>
        <TextInput
          accessibilityLabel={label}
          accessibilityHint={error || hint}
          placeholderTextColor={c.ink3}
          secureTextEntry={secure && !shown}
          {...input}
          style={[styles.input, { borderColor: error ? c.critical : c.lineStrong, color: c.ink, backgroundColor: c.surface2 }, secure && { paddingRight: 44 }, style]}
        />
        {secure && (
          <Pressable accessibilityRole="button" accessibilityLabel={shown ? "Hide password" : "Show password"} onPress={() => setShown(!shown)}
            hitSlop={8} style={styles.eye}>
            <Ionicons name={shown ? "eye-off-outline" : "eye-outline"} size={20} color={c.ink3} />
          </Pressable>
        )}
      </View>
      {error ? <Text accessibilityRole="alert" style={{ color: c.critical, fontSize: 13, marginTop: 6, lineHeight: 18 }}>{error}</Text>
        : hint ? <Text style={{ color: c.ink3, fontSize: 13, marginTop: 6 }}>{hint}</Text> : null}
    </View>
  );
}

export function Checkbox({ checked, onChange, children, error }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; error?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ marginBottom: 14 }}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => onChange(!checked)}
        style={[styles.checkRow, { backgroundColor: c.surface2, borderColor: error ? c.critical : "transparent" }]}>
        <View style={[styles.checkBox, { borderColor: checked ? c.brand : c.lineStrong, backgroundColor: checked ? c.brand : c.surface }]}>
          {checked && <Ionicons name="checkmark" size={14} color={c.brandInk} />}
        </View>
        <View style={{ flex: 1 }}>{children}</View>
      </Pressable>
      {!!error && <Text accessibilityRole="alert" style={{ color: c.critical, fontSize: 13, marginTop: 6 }}>{error}</Text>}
    </View>
  );
}

type Tone = "good" | "warning" | "serious" | "critical" | "neutral" | "info";

export function Badge({ tone = "neutral", label }: { tone?: Tone; label: string }) {
  const { c } = useTheme();
  const map: Record<Tone, [string, string, IconName | null]> = {
    good: [c.goodSoft, c.good, "checkmark-circle"], warning: [c.warningSoft, c.warning, "time-outline"],
    serious: [c.seriousSoft, c.serious, "warning-outline"], critical: [c.criticalSoft, c.critical, "shield-outline"],
    neutral: [c.surface2, c.ink2, null], info: [c.brandSoft, c.brand, null],
  };
  const [bg, fg, icon] = map[tone];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {icon && <Ionicons name={icon} size={13} color={fg} />}
      <Text style={{ color: fg, fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

const STATUS: Record<string, [Tone, string]> = {
  active: ["good", "Active"], verified: ["good", "Verified"], signed: ["good", "Signed"], executed: ["good", "Executed"],
  paid: ["good", "Paid"], completed: ["good", "Completed"], succeeded: ["good", "Passed"],
  proposed: ["warning", "Awaiting adviser"], adviser_approved: ["warning", "Awaiting you"], onboarding: ["warning", "Onboarding"],
  issued: ["warning", "Issued"], running: ["warning", "In progress"], client_confirmed: ["warning", "Confirmed"],
  review: ["serious", "Needs review"], open: ["serious", "Open"],
  blocked: ["critical", "Blocked"], failed: ["critical", "Failed"], rejected: ["neutral", "Declined"], superseded: ["neutral", "Superseded"],
};

export function StatusBadge({ status }: { status: string }) {
  const [tone, label] = STATUS[status] ?? ["neutral", titleCase(status)];
  return <Badge tone={tone} label={label} />;
}

export function ErrorNote({ message }: { message: string }) {
  const { c } = useTheme();
  return (
    <View accessibilityRole="alert" style={[styles.note, { backgroundColor: c.criticalSoft }]}>
      <Ionicons name="alert-circle-outline" size={18} color={c.critical} />
      <Text style={{ color: c.critical, flex: 1, fontSize: 14, lineHeight: 20 }}>{message}</Text>
    </View>
  );
}

export function Notice({ children, tone = "info", icon = "checkmark-circle-outline" }: { children: ReactNode; tone?: "info" | "good" | "warning"; icon?: IconName }) {
  const { c } = useTheme();
  const [bg, fg] = tone === "good" ? [c.goodSoft, c.good] : tone === "warning" ? [c.warningSoft, c.warning] : [c.brandSoft, c.brand];
  return (
    <View accessibilityRole="summary" style={[styles.note, { backgroundColor: bg }]}>
      <Ionicons name={icon} size={18} color={fg} />
      <Text style={{ color: fg, flex: 1, fontSize: 14, lineHeight: 20 }}>{children}</Text>
    </View>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  const { c } = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} style={{ paddingVertical: 48, alignItems: "center", gap: 10 }}>
      <Armillary size={92} />
      <Text style={{ color: c.ink3 }}>{label}</Text>
    </View>
  );
}

export function Empty({ icon = "file-tray-outline", children }: { icon?: IconName; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", paddingVertical: 20, gap: 8 }}>
      <View style={[styles.emptyIcon, { backgroundColor: c.brandSoft, borderWidth: 1, borderColor: c.brandLine }]}><Ionicons name={icon} size={20} color={c.brand} /></View>
      <Text style={{ color: c.ink3, textAlign: "center", lineHeight: 20 }}>{children}</Text>
    </View>
  );
}

/** Label/value rows, for facts about one thing. */
export function Rows({ items }: { items: [string, ReactNode][] }) {
  const { c } = useTheme();
  return (
    <View>
      {items.map(([k, v], i) => (
        <View key={k} style={[styles.kv, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
          <Text style={{ color: c.ink3, flex: 1, marginRight: 12, lineHeight: 20 }}>{k}</Text>
          {typeof v === "string" ? <Text style={{ color: c.ink, fontWeight: "600", maxWidth: "50%", textAlign: "right", lineHeight: 20 }}>{v}</Text> : v}
        </View>
      ))}
    </View>
  );
}

/** A headline number. With onPress it opens the screen behind the number. */
export function Stat({ label, value, hint, icon, attention, onPress }: { label: string; value: string; hint?: string; icon?: IconName; attention?: boolean; onPress?: () => void }) {
  const { c } = useTheme();
  const rise = useRise(true);
  const shown = useCountUp(value);
  const card = (
    <Animated.View accessibilityLabel={`${label}: ${value}`} style={[styles.stat, { backgroundColor: c.surface, borderColor: attention ? c.serious + "66" : c.line, boxShadow: `0 10px 22px ${c.shadow}` }, rise]}>
      {/* A glow in the corner behind the icon. */}
      <View pointerEvents="none" style={{ position: "absolute", top: -46, right: -46, width: 120, height: 120, borderRadius: 60, backgroundColor: attention ? c.serious : c.brand, opacity: 0.1 }} />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: c.ink2, fontSize: 13, fontWeight: "500", flex: 1 }}>{label}</Text>
        {icon && (
          <View style={[styles.iconTile, { width: 28, height: 28, backgroundColor: attention ? c.seriousSoft : c.brandSoft }]}>
            <Ionicons name={icon} size={15} color={attention ? c.serious : c.brand} />
          </View>
        )}
      </View>
      <Text style={{ color: attention ? c.serious : c.ink, fontSize: 26, fontWeight: "700", marginTop: 6, fontVariant: ["tabular-nums"] }}>{shown}</Text>
      {!!hint && <Text style={{ color: c.ink3, fontSize: 12, marginTop: 4 }}>{hint}</Text>}
    </Animated.View>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityHint="Opens the details" onPress={onPress}
      style={({ pressed }) => ({ flex: 1, minWidth: 150, opacity: pressed ? 0.7 : 1 })}>{card}</Pressable>
  ) : card;
}

/** Horizontal stepper for long flows. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  const { c } = useTheme();
  return (
    <View accessibilityLabel={`Step ${current + 1} of ${steps.length}: ${steps[current] ?? ""}`} style={{ marginBottom: 16 }}>
      <View style={{ flexDirection: "row", gap: 4 }}>
        {steps.map((s, i) => (
          <View key={s} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < current ? c.brand : i === current ? c.brandLine : c.surface3 }} />
        ))}
      </View>
      <Text style={{ color: c.ink3, fontSize: 12, marginTop: 6 }}>Step {Math.min(current + 1, steps.length)} of {steps.length} · {steps[current] ?? "Done"}</Text>
    </View>
  );
}

/** Allocation by asset class: one bar, then a legend. Colour follows the class. */
export function AllocationBar({ byClass, total }: { byClass: Record<string, number>; total: number }) {
  const { c, series } = useTheme();
  const keys = ["equity", "debt", "alternatives", "cash"];
  return (
    <View>
      <View accessibilityLabel={keys.map((k) => `${k} ${(((byClass[k] ?? 0) / (total || 1)) * 100).toFixed(1)}%`).join(", ")}
        style={{ flexDirection: "row", height: 14, borderRadius: 4, overflow: "hidden", gap: 2, marginVertical: 10 }}>
        {keys.map((k) => (byClass[k] ?? 0) > 0 && <View key={k} style={{ flex: byClass[k], backgroundColor: series[k] }} />)}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 6, columnGap: 16 }}>
        {keys.map((k) => (
          <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: series[k] }} />
            <Text style={{ color: c.ink2, fontSize: 13 }}>{titleCase(k)}</Text>
            <Text style={{ color: c.ink, fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
              {(((byClass[k] ?? 0) / (total || 1)) * 100).toFixed(1)}%
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export interface DriftRow { asset_class: string; weight: number; target: number; low: number; high: number; breach: boolean }

/** Where each class sits against its permitted band: shaded band, target line, dot for today. */
export function DriftBands({ rows }: { rows: DriftRow[] }) {
  const { c, series } = useTheme();
  const max = Math.min(100, Math.ceil(Math.max(...rows.flatMap((r) => [r.weight, r.high]), 10) / 10) * 10 + 5);
  const x = (v: number) => `${(v / max) * 100}%` as const;
  return (
    <View style={{ gap: 12 }}>
      {rows.map((r) => (
        <View key={r.asset_class} accessibilityLabel={`${r.asset_class}: ${r.weight.toFixed(1)}%, permitted ${r.low} to ${r.high}, target ${r.target}${r.breach ? ", outside band" : ""}`}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
            <Text style={{ color: c.ink2, fontSize: 13 }}>{titleCase(r.asset_class)}</Text>
            <Text style={{ color: r.breach ? c.critical : c.ink, fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{r.weight.toFixed(1)}%</Text>
          </View>
          <View style={{ height: 16, justifyContent: "center" }}>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: c.surface2 }} />
            <View style={{ position: "absolute", left: x(r.low), width: x(r.high - r.low), height: 10, borderRadius: 3, backgroundColor: c.band }} />
            <View style={{ position: "absolute", left: x(r.target), width: 2, height: 16, backgroundColor: c.ink2 }} />
            <View style={{ position: "absolute", left: x(r.weight), marginLeft: -6, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: c.surface, backgroundColor: series[r.asset_class] }} />
          </View>
        </View>
      ))}
      <Text style={{ color: c.ink3, fontSize: 12 }}>Shaded area is the permitted band. The vertical line is the target.</Text>
    </View>
  );
}

/** A two- or three-way switch, like the web app's tabs. */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { c } = useTheme();
  return (
    <View accessibilityRole="tablist" style={[styles.segment, { backgroundColor: c.surface2, borderColor: c.line }]}>
      {options.map((o) => (
        <Pressable key={o.value} accessibilityRole="tab" accessibilityState={{ selected: value === o.value }} onPress={() => onChange(o.value)}
          style={[styles.segmentItem, value === o.value && { backgroundColor: c.surface, boxShadow: `0 3px 10px ${c.shadow}` }]}>
          <Text style={{ color: value === o.value ? c.brand : c.ink3, fontWeight: "600", fontSize: 13 }}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Logo({ size = 40 }: { size?: number }) {
  const { c } = useTheme();
  const needle = useNeedle();
  return (
    <View accessibilityLabel="Advisly" style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: c.brand, alignItems: "center", justifyContent: "center", overflow: "hidden", boxShadow: `0 8px 20px ${c.brand}55` }}>
      {/* A second colour in one corner stands in for a gradient. */}
      <View pointerEvents="none" style={{ position: "absolute", right: -size * 0.35, bottom: -size * 0.35, width: size, height: size, borderRadius: size, backgroundColor: c.accent, opacity: 0.75 }} />
      <Animated.View style={{ transform: [{ rotate: needle }] }}>
        <Ionicons name="compass-outline" size={size * 0.62} color={c.brandInk} />
      </Animated.View>
    </View>
  );
}

export const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 48 },
  h1: { fontSize: 26, fontWeight: "700", letterSpacing: -0.4 },
  h2: { fontSize: 16, fontWeight: "700" },
  card: { borderWidth: 1, borderRadius: 16, padding: 16, marginBottom: 14 },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 12 },
  iconTile: { width: 30, height: 30, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  button: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, overflow: "hidden" },
  sheen: { position: "absolute", top: 0, left: 0, right: 0, height: "52%", backgroundColor: "#ffffff", opacity: 0.14 },
  buttonText: { fontSize: 16, fontWeight: "600" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16, minHeight: 48 },
  eye: { position: "absolute", right: 12, top: 0, bottom: 0, justifyContent: "center" },
  checkRow: { flexDirection: "row", gap: 12, padding: 12, borderRadius: 10, borderWidth: 1, alignItems: "flex-start" },
  checkBox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: "center", justifyContent: "center", marginTop: 1 },
  badge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: "flex-start" },
  note: { flexDirection: "row", gap: 8, alignItems: "flex-start", padding: 12, borderRadius: 10, marginBottom: 12 },
  emptyIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  kv: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", paddingVertical: 9 },
  stat: { flex: 1, borderWidth: 1, borderRadius: 16, padding: 14, minWidth: 150, overflow: "hidden" },
  segment: { flexDirection: "row", borderRadius: 10, borderWidth: 1, padding: 3, marginBottom: 14 },
  segmentItem: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 8 },
});
