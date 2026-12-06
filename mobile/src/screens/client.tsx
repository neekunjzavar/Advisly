// The client's portfolio, proposals to confirm, holdings, risk profile and invoices.
import * as Haptics from "expo-haptics";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { api } from "../api";
import type { ClientStack } from "../nav";
import { useLoad, useSession } from "../session";
import { useTheme } from "../theme";
import { orderText } from "../legs";
import type { ClientDetail, Proposal } from "../types";
import { adviserStep, type MyAdvisor } from "./advisory";
import { StartPortfolio } from "./holdings";
import { AllocationBar, Badge, Body, Button, Card, DriftBands, Empty, ErrorNote, H1, inr, inrShort, Loading, Notice, Rows, Screen, Stat, StatSheet, StatusBadge, titleCase } from "../ui";

const tap = () => { if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); };

function ProposalCard({ p, onDone }: { p: Proposal; onDone: () => void }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const [executed, setExecuted] = useState(false);

  const confirm = async () => {
    setBusy("confirm");
    setError("");
    try {
      const r = await api<{ status: string; proposal: Proposal }>(`/proposals/${p.id}/confirm`, { method: "POST" });
      if (r.status === "blocked") setBlocked((r.proposal.gate_result?.checks ?? []).filter((k) => !k.passed).map((k) => k.detail));
      else if (r.status === "executed") { tap(); setExecuted(true); setTimeout(onDone, 1200); }
      else setError("We could not reach the execution venue. Nothing was traded. Please try again later.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const decline = async () => {
    setBusy("decline");
    try {
      await api(`/proposals/${p.id}/reject`, { body: { reason: "Client declined in the app" } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };

  if (blocked) {
    return (
      <Card title="This trade was stopped" icon="shield-outline" tone="critical">
        <Body>Nothing was traded and your portfolio has not changed. Your adviser has been told.</Body>
        {blocked.map((b) => <Body key={b} style={{ marginTop: 6 }}>• {b}</Body>)}
      </Card>
    );
  }
  if (executed) return <Notice tone="good">Done. Your orders were placed through the execution router.</Notice>;

  return (
    <Card title="Your adviser recommends a change" icon="sparkles-outline" tone="brand" right={<StatusBadge status={p.status} />}>
      {!!p.client_note && <Body style={{ marginBottom: 10 }}>{p.client_note}</Body>}
      {p.legs.map((l) => (
        <View key={l.leg_id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 9, borderTopWidth: 1, borderTopColor: c.line, gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.ink, fontWeight: "600" }}>{l.side === "sell" ? "Sell" : "Buy"} · {l.name}</Text>
            {!!l.reason && <Text style={{ color: c.ink3, fontSize: 12, marginTop: 2 }}>{l.reason}</Text>}
          </View>
          <Text style={{ color: c.ink, fontWeight: "600", fontVariant: ["tabular-nums"], maxWidth: "55%", textAlign: "right" }}>{orderText(l)}</Text>
        </View>
      ))}
      {!!error && <View style={{ marginTop: 10 }}><ErrorNote message={error} /></View>}
      <Button label="Confirm" icon="checkmark" busy={busy === "confirm"} disabled={!!busy} onPress={confirm} />
      <Button label="Decline" variant="secondary" busy={busy === "decline"} disabled={!!busy} onPress={decline} />
      <Body muted small style={{ marginTop: 8 }}>Using us to execute is free and optional; you may act through anyone else. Investments carry market risk.</Body>
    </Card>
  );
}

export function ClientHome() {
  const { c } = useTheme();
  const { session } = useSession();
  const navigation = useNavigation<NativeStackNavigationProp<ClientStack>>();
  const id = session!.user.client_id!;
  const { data, error, refreshing, reload } = useLoad(() => api<ClientDetail>(`/clients/${id}`), [id]);
  // Refresh when coming back from adding holdings or finishing onboarding.
  useEffect(() => navigation.addListener("focus", () => { void reload(); }), [navigation, reload]);
  // Choosing an adviser comes between a finished set-up and the dashboard, so a client who has never asked one goes there first.
  // Checked again whenever Home shows, so the Android back button cannot skip the step.
  const active = data?.client.status === "active";
  useEffect(() => {
    if (!active) return;
    const check = () => {
      if (adviserStep.passed) return;
      api<MyAdvisor>("/me/advisor").then((my) => {
        if (!my.active && my.requests.length === 0 && !my.ever_asked && !adviserStep.passed) navigation.navigate("ChooseAdviser");
      }).catch(() => undefined);
    };
    check();
    return navigation.addListener("focus", check);
  }, [active, navigation]);

  if (!data) return <Screen>{error ? <><ErrorNote message={error} /><Button label="Try again" onPress={reload} /></> : <Loading />}</Screen>;
  const v = data.valuation;
  const rp = data.risk_profile;
  const waiting = data.proposals.filter((p) => p.status === "adviser_approved");
  const gain = v.total_value - v.cash - v.cost_basis;
  const first = data.client.name.split(" ")[0];

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <H1 sub={data.client.status === "onboarding" ? "Let's finish setting up your advisory account." : "Here is where your money stands."}>Hello, {first}</H1>
      {data.client.status === "onboarding" && (
        <Card title="Finish setting up your account" icon="list-outline" tone="brand"
          sub={data.onboarding ? `${data.onboarding.steps.filter((s) => s.status === "completed").length} of ${data.onboarding.steps.length} steps done` : undefined}>
          <Body>Verify your identity, answer a few questions about risk, and sign your agreement. It takes about ten minutes.</Body>
          <Button label="Continue" icon="arrow-forward" onPress={() => navigation.navigate("Onboarding")} />
        </Card>
      )}
      {!!data.segregation_issue && <ErrorNote message={`Advice is on hold: ${data.segregation_issue}`} />}
      {waiting.map((p) => <ProposalCard key={p.id} p={p} onDone={reload} />)}
      {data.client.status === "active" && v.total_value === 0 && <StartPortfolio clientId={id} onChanged={reload} />}

      {v.total_value > 0 && (
        <>
          <StatSheet style={{ marginBottom: 14 }}>
            <Stat icon="wallet-outline" label="Portfolio value" value={inrShort(v.total_value)} onPress={() => navigation.navigate("Holdings")} />
            <Stat icon="trending-up-outline" label="Unrealised gain" value={inrShort(gain)} hint={v.cost_basis ? `${((gain / v.cost_basis) * 100).toFixed(1)}% on cost` : undefined}
              onPress={() => navigation.navigate("Holdings")} />
          </StatSheet>
          <Card title="Allocation" icon="pie-chart-outline" sub={rp ? `${rp.category} risk profile` : undefined}>
            <AllocationBar byClass={v.by_class} total={v.total_value} />
          </Card>
          {data.drift && (
            <Card title="Against your agreed bands" icon="speedometer-outline"
              right={data.drift.breached ? <Badge tone="serious" label="Outside band" /> : <Badge tone="good" label="Within bands" />}>
              <DriftBands rows={data.drift.rows} />
            </Card>
          )}
          <Card title="Holdings" icon="layers-outline" sub={`${v.positions.length} ${v.positions.length === 1 ? "position" : "positions"} · cash ${inr(v.cash)}`}
            onTitlePress={() => navigation.navigate("Holdings", { focus: "holdings" })} titleHint="Opens your holdings in Investments"
            right={<Text accessibilityRole="link" onPress={() => navigation.navigate("Holdings")} style={{ color: c.brand, fontWeight: "600" }}>Manage</Text>}>
            {v.positions.map((pos) => (
              <Pressable key={pos.instrument_id} accessibilityRole="link" accessibilityHint="Opens your holdings in Investments"
                onPress={() => navigation.navigate("Holdings", { focus: "holdings" })}
                style={({ pressed }) => ({ flexDirection: "row", justifyContent: "space-between", paddingVertical: 9, borderTopWidth: 1, borderTopColor: "transparent", gap: 10, opacity: pressed ? 0.6 : 1 })}>
                <View style={{ flex: 1 }}>
                  <Body style={{ color: c.ink, fontWeight: "600" }}>{pos.name}</Body>
                  <Body muted small>{titleCase(pos.asset_class)} · {pos.weight.toFixed(1)}%</Body>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Body>{inr(pos.value)}</Body>
                  <GainText value={pos.gain} />
                </View>
              </Pressable>
            ))}
          </Card>
        </>
      )}

      {data.proposals.filter((p) => p.status !== "adviser_approved").length > 0 && (
        <Card title="Past recommendations" icon="time-outline"
          onTitlePress={() => navigation.navigate("ClientTabs", { screen: "AdviceTab" })} titleHint="Opens all your advice">
          {data.proposals.filter((p) => p.status !== "adviser_approved").slice(0, 8).map((p) => (
            <Pressable key={p.id} accessibilityRole="link" accessibilityHint="Opens this recommendation in Advice"
              onPress={() => navigation.navigate("Advice", { id: p.id })}
              style={({ pressed }) => ({ paddingVertical: 8, gap: 4, opacity: pressed ? 0.6 : 1 })}>
              <Body>{p.summary}</Body>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <StatusBadge status={p.status} />
                <Body muted small>{titleCase(p.kind)}</Body>
              </View>
            </Pressable>
          ))}
        </Card>
      )}

      {rp && (
        <Card title="Your risk profile" icon="person-circle-outline" right={rp.signed_at ? <StatusBadge status="signed" /> : <Badge tone="warning" label="Unsigned" />}>
          <Body>{rp.rationale}</Body>
          <Rows items={[["Category", rp.category], ["Capacity", `${rp.capacity_score}/100`], ["Appetite", `${rp.appetite_score}/100`],
            ...(rp.review_due ? [["Review by", new Date(rp.review_due).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })] as [string, string]] : [])]} />
        </Card>
      )}

      {data.invoices.length > 0 && (
        <Card title="Invoices" icon="receipt-outline" sub="GST is charged on top of the advisory fee">
          {data.invoices.map((i) => (
            <View key={i.id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8 }}>
              <View><Body>{i.period}</Body><Body muted small>{i.number}</Body></View>
              <View style={{ alignItems: "flex-end", gap: 4 }}><Body>{inr(i.fee + i.gst)}</Body><StatusBadge status={i.status} /></View>
            </View>
          ))}
        </Card>
      )}

      <Body muted small>Sandbox. All data is synthetic.</Body>
    </Screen>
  );
}

function GainText({ value }: { value: number }) {
  const { c } = useTheme();
  return <Text style={{ color: value < 0 ? c.critical : c.good, fontSize: 12, fontVariant: ["tabular-nums"] }}>{value < 0 ? "" : "+"}{inr(value)}</Text>;
}
