// A date picked in three taps: the year, then the month, then the day.
import { Ionicons } from "@expo/vector-icons";
import { useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useTheme } from "./theme";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const YEAR_ROW = 52;
const pad = (n: number) => String(n).padStart(2, "0");

/** Reads "DD/MM/YYYY" into numbers; zeros when it is not a whole date. */
function parts(value: string): [number, number, number] {
  const m = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? [Number(m[3]), Number(m[2]), Number(m[1])] : [0, 0, 0];
}

type View3 = "year" | "month" | "day";

type FieldProps = { label: string; value: string; onChange: (value: string) => void; error?: string; hint?: string };

/** A date of birth for an adult: years from 18 to 100 years ago. */
export function DobField(props: FieldProps) {
  const thisYear = new Date().getFullYear();
  return <DateField {...props} fromYear={thisYear - 100} toYear={thisYear - 18} placeholder="Choose your date of birth" />;
}

/**
 * The value stays "DD/MM/YYYY", as the typed fields used, so the existing checks still apply. Opening it again starts
 * on the chosen month; the header steps back to the month or the year. noFuture shuts off days after today.
 */
export function DateField({ label, value, onChange, error, hint, fromYear, toYear, placeholder, noFuture, todayButton }: FieldProps & {
  fromYear: number; toYear: number; placeholder: string; noFuture?: boolean; todayButton?: boolean;
}) {
  const { c } = useTheme();
  const years = Array.from({ length: toYear - fromYear + 1 }, (_, i) => toYear - i);
  const now = new Date();
  const [ty, tm, td] = [now.getFullYear(), now.getMonth() + 1, now.getDate()];
  const future = (y: number, m: number, d = 1) => !!noFuture && (y > ty || (y === ty && (m > tm || (m === tm && d > td))));
  const [vy, vm, vd] = parts(value);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View3>("year");
  const [year, setYear] = useState(0);
  const [month, setMonth] = useState(0);
  const yearList = useRef<ComponentRef<typeof ScrollView>>(null);

  const show = () => {
    if (vy) {
      setYear(vy);
      setMonth(vm);
      setView("day");
    } else setView("year");
    setOpen(true);
  };
  const pickDay = (d: number) => {
    onChange(`${pad(d)}/${pad(month)}/${year}`);
    setOpen(false);
  };

  const cell = (selected: boolean, width: `${number}%`, off = false) => ({
    width, height: 44, alignItems: "center" as const, justifyContent: "center" as const, borderRadius: 8,
    backgroundColor: selected ? c.brand : "transparent", opacity: off ? 0.3 : 1,
  });
  const cellText = (selected: boolean) => ({ color: selected ? c.brandInk : c.ink, fontSize: 16, fontWeight: (selected ? "700" : "500") as "700" | "500" });
  const crumb = (active: boolean) => ({ color: active ? c.ink : c.brand, fontSize: 16, fontWeight: "700" as const });

  const daysIn = new Date(year, month, 0).getDate();
  const lead = (new Date(year, month - 1, 1).getDay() + 6) % 7; // Monday first
  const display = vy ? `${vd} ${MONTHS[vm - 1]} ${vy}` : "";

  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: c.ink2, fontWeight: "600", marginBottom: 6, fontSize: 14 }}>{label}</Text>
      <Pressable onPress={show} accessibilityRole="button" accessibilityLabel={`${label}: ${display || "not chosen"}`} accessibilityHint="Opens a picker: year, then month, then day"
        style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, minHeight: 48,
          borderColor: error ? c.critical : c.lineStrong, backgroundColor: c.surface }}>
        <Text style={{ color: display ? c.ink : c.ink3, fontSize: 16 }}>{display || placeholder}</Text>
        <Ionicons name="calendar-outline" size={20} color={c.ink3} />
      </Pressable>
      {error ? <Text accessibilityRole="alert" style={{ color: c.critical, fontSize: 13, marginTop: 6, lineHeight: 18 }}>{error}</Text>
        : hint ? <Text style={{ color: c.ink3, fontSize: 13, marginTop: 6 }}>{hint}</Text> : null}

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, justifyContent: "flex-end" }}>
          <Pressable style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.45)" }}
            onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close the date picker" />
          <View accessibilityViewIsModal style={{ backgroundColor: c.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, paddingBottom: 32,
            borderTopWidth: 1, borderColor: c.lineStrong }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 }}>
              <Pressable onPress={() => setView("year")} accessibilityRole="button" hitSlop={8}>
                <Text style={crumb(view === "year")}>{view === "year" ? "Choose the year" : String(year)}</Text>
              </Pressable>
              {view !== "year" && (
                <>
                  <Ionicons name="chevron-forward" size={14} color={c.ink3} />
                  <Pressable onPress={() => setView("month")} accessibilityRole="button" hitSlop={8}>
                    <Text style={crumb(view === "month")}>{view === "month" ? "Choose the month" : MONTHS[month - 1]}</Text>
                  </Pressable>
                </>
              )}
              {view === "day" && <><Ionicons name="chevron-forward" size={14} color={c.ink3} /><Text style={crumb(true)}>Day</Text></>}
              {todayButton && (
                <Pressable onPress={() => { onChange(`${pad(td)}/${pad(tm)}/${ty}`); setOpen(false); }} accessibilityRole="button" hitSlop={8}
                  style={{ marginLeft: "auto", marginRight: 12 }}>
                  <Text style={crumb(false)}>Today</Text>
                </Pressable>
              )}
              <Pressable onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={todayButton ? undefined : { marginLeft: "auto" }}>
                <Ionicons name="close" size={22} color={c.ink3} />
              </Pressable>
            </View>

            {view === "year" && (
              <ScrollView ref={yearList} style={{ maxHeight: YEAR_ROW * 6 }}
                onLayout={() => {
                  const at = years.indexOf(year || vy);
                  if (at > 0) yearList.current?.scrollTo({ y: Math.max(0, Math.floor(at / 4) * YEAR_ROW - YEAR_ROW * 2), animated: false });
                }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                  {years.map((y) => (
                    <View key={y} style={{ width: "25%", height: YEAR_ROW, padding: 3 }}>
                      <Pressable onPress={() => { setYear(y); setView("month"); }} accessibilityRole="button" accessibilityState={{ selected: y === vy }}
                        style={[cell(y === vy, "100%"), { height: "100%" }]}>
                        <Text style={cellText(y === vy)}>{y}</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              </ScrollView>
            )}

            {view === "month" && (
              <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                {MONTHS.map((name, i) => {
                  const selected = year === vy && i + 1 === vm;
                  const off = future(year, i + 1);
                  return (
                    <View key={name} style={{ width: "33.33%", padding: 3 }}>
                      <Pressable onPress={() => { setMonth(i + 1); setView("day"); }} accessibilityRole="button" accessibilityLabel={`${name} ${year}`}
                        disabled={off} accessibilityState={{ selected, disabled: off }} style={cell(selected, "100%", off)}>
                        <Text style={cellText(selected)}>{name.slice(0, 3)}</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}

            {view === "day" && (
              <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                {WEEKDAYS.map((w) => (
                  <View key={w} style={{ width: `${100 / 7}%`, alignItems: "center", paddingVertical: 4 }} importantForAccessibility="no-hide-descendants">
                    <Text style={{ color: c.ink3, fontSize: 12, fontWeight: "600" }}>{w}</Text>
                  </View>
                ))}
                {Array.from({ length: lead }, (_, i) => <View key={`x${i}`} style={{ width: `${100 / 7}%` }} />)}
                {Array.from({ length: daysIn }, (_, i) => i + 1).map((d) => {
                  const selected = year === vy && month === vm && d === vd;
                  const off = future(year, month, d);
                  return (
                    <View key={d} style={{ width: `${100 / 7}%`, padding: 2 }}>
                      <Pressable onPress={() => pickDay(d)} accessibilityRole="button" accessibilityLabel={`${d} ${MONTHS[month - 1]} ${year}`}
                        disabled={off} accessibilityState={{ selected, disabled: off }} style={cell(selected, "100%", off)}>
                        <Text style={cellText(selected)}>{d}</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}
