// Advisly mobile: the whole client journey (sign-up, e-KYC, risk profile, agreement, portfolio, one-tap
// confirmation) and the staff essentials (overview, approvals, client files), on one app.
import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DarkTheme, DefaultTheme, NavigationContainer, createNavigationContainerRef, type LinkingOptions } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useFonts } from "expo-font";
import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { api, settingUp } from "./src/api";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { AdvisorStack, AuthStack, ClientStack, StaffStack } from "./src/nav";
import { loadNavState, saveNavState } from "./src/navstate";
import { AccountScreen, ChangePasswordScreen, LockScreen } from "./src/screens/account";
import { AdviserApply } from "./src/screens/apply";
import {
  AdviceInbox, AdviceScreen, AdvisorHome, AdvisorRecommendations, ChooseAdviserStepScreen, ClientRequests, MyAdviserScreen, MyClients, PortfolioCheckScreen, RecommendationScreen,
  WorkspaceScreen,
} from "./src/screens/advisory";
import { AcceptInvite, Forgot, Reset, SignIn, SignUp, Welcome } from "./src/screens/auth";
import { ClientHome } from "./src/screens/client";
import { AdvisorAuditScreen, AdvisorFeesScreen, AdvisorGrievancesScreen } from "./src/screens/compliance";
import { AddHoldingScreen, HoldingsScreen } from "./src/screens/holdings";
import { OnboardingScreen } from "./src/screens/onboarding";
import { AgentsScreen, BillingScreen, ComplianceScreen, DeveloperScreen, FirmAuditScreen, MoreScreen, TeamScreen } from "./src/screens/firm";
import { PlanScreen } from "./src/screens/plan";
import { ApprovalsScreen, ClientDetailScreen, ClientsScreen, ProposalReview, StaffOverview } from "./src/screens/staff";
import { SessionProvider, useSession } from "./src/session";
import { CopilotScreen, FirmTaxScreen, ResearchScreen, TaxHarvestScreen } from "./src/screens/tools";
import { DISPLAY, ThemeProvider, useTheme } from "./src/theme";
import { Loading } from "./src/ui";

const Auth = createNativeStackNavigator<AuthStack>();
const ClientNav = createNativeStackNavigator<ClientStack>();
const StaffNav = createNativeStackNavigator<StaffStack>();
const AdvisorNav = createNativeStackNavigator<AdvisorStack>();
const Tabs = createBottomTabNavigator();
const navigation = createNavigationContainerRef<any>(); // eslint-disable-line @typescript-eslint/no-explicit-any

const linking: LinkingOptions<AuthStack> = {
  prefixes: ["magellan://"],
  config: { screens: { Reset: "reset-password", SignIn: "sign-in", SignUp: "sign-up", AdviserApply: "apply", Invite: "advisors/invite" } },
};

function useHeader() {
  const { c } = useTheme();
  return {
    headerStyle: { backgroundColor: c.bg },
    headerTintColor: c.ink,
    headerTitleStyle: { color: c.ink, fontFamily: DISPLAY, fontSize: 20 },
    headerShadowVisible: false,
    contentStyle: { backgroundColor: c.bg },
  };
}

function useTabs() {
  const { c } = useTheme();
  return {
    headerShown: false,
    tabBarActiveTintColor: c.brand,
    tabBarInactiveTintColor: c.ink3,
    tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.line },
  };
}

const icon = (name: React.ComponentProps<typeof Ionicons>["name"]) =>
  ({ color, size }: { color: string; size: number }) => <Ionicons name={name} size={size} color={color} />;

function ClientTabs() {
  const options = useTabs();
  return (
    <Tabs.Navigator screenOptions={options}>
      <Tabs.Screen name="Home" component={ClientHome} options={{ title: "Portfolio", tabBarIcon: icon("wallet-outline") }} />
      <Tabs.Screen name="AdviceTab" component={AdviceInbox} options={{ title: "Advice", tabBarIcon: icon("mail-outline") }} />
      <Tabs.Screen name="Adviser" component={MyAdviserScreen} options={{ title: "Adviser", tabBarIcon: icon("people-outline") }} />
      <Tabs.Screen name="Plan" component={PlanScreen} options={{ title: "Plan", tabBarIcon: icon("flag-outline") }} />
      <Tabs.Screen name="Account" component={AccountScreen} options={{ tabBarIcon: icon("person-circle-outline") }} />
    </Tabs.Navigator>
  );
}

// Advisers work only with clients who chose them and whose request they accepted.
interface Badges { requests: number; attention: number; grievances: number }

/** What is waiting for the adviser, by tab. Refreshed every 30 seconds while the app is open. */
function useBadges() {
  const [badges, setBadges] = useState<Badges | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api<Badges>("/advisor/badges").then((b) => live && setBadges(b)).catch(() => undefined);
    void load();
    const t = setInterval(load, 30000);
    return () => { live = false; clearInterval(t); };
  }, []);
  return badges;
}

function AdvisorTabs() {
  const options = useTabs();
  const badges = useBadges();
  const count = (n?: number) => (n ? n : undefined);
  return (
    <Tabs.Navigator screenOptions={options}>
      <Tabs.Screen name="Dashboard" component={AdvisorHome} options={{ tabBarIcon: icon("speedometer-outline") }} />
      <Tabs.Screen name="Requests" component={ClientRequests} options={{ tabBarIcon: icon("mail-unread-outline"), tabBarBadge: count(badges?.requests) }} />
      <Tabs.Screen name="MyClients" component={MyClients} options={{ title: "Clients", tabBarIcon: icon("people-outline"), tabBarBadge: count(badges?.attention) }} />
      <Tabs.Screen name="Recommendations" component={AdvisorRecommendations} options={{ title: "Advice", tabBarIcon: icon("document-text-outline") }} />
      <Tabs.Screen name="Account" component={AccountScreen} options={{ tabBarIcon: icon("person-circle-outline") }} />
    </Tabs.Navigator>
  );
}

function StaffTabs() {
  const options = useTabs();
  const { session } = useSession();
  const adviser = ["adviser", "admin"].includes(session!.user.role);
  return (
    <Tabs.Navigator screenOptions={options}>
      <Tabs.Screen name="Overview" component={StaffOverview} options={{ tabBarIcon: icon("speedometer-outline") }} />
      {adviser && <Tabs.Screen name="Approvals" component={ApprovalsScreen} options={{ title: "Proposals", tabBarIcon: icon("checkmark-done-outline") }} />}
      <Tabs.Screen name="Clients" component={ClientsScreen} options={{ tabBarIcon: icon("people-outline") }} />
      <Tabs.Screen name="More" component={MoreScreen} options={{ tabBarIcon: icon("grid-outline") }} />
      <Tabs.Screen name="Account" component={AccountScreen} options={{ tabBarIcon: icon("person-circle-outline") }} />
    </Tabs.Navigator>
  );
}

function Root() {
  const { c, dark } = useTheme();
  const { ready, session, locked } = useSession();
  const header = useHeader();
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const userId = session?.user.id ?? null;
  const [nav, setNav] = useState<{ user: string | null; state: object | undefined; loaded: boolean }>({ user: null, state: undefined, loaded: false });

  // Reopen the last screen once the session has been checked with the server. Each screen still loads its own
  // data, so a record whose access ended shows "no access" instead of stale details.
  useEffect(() => {
    if (!ready) return;
    if (!userId) return setNav({ user: null, state: undefined, loaded: true });
    let live = true;
    void loadNavState(userId).then((state) => live && setNav({ user: userId, state, loaded: true }));
    return () => { live = false; };
  }, [ready, userId]);

  // A tapped notification opens the screen it is about.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as { screen?: string; proposal_id?: string; client_id?: string };
      if (!navigation.isReady()) return;
      if (data.screen === "onboarding" || settingUp(sessionRef.current?.user)) navigation.navigate("Onboarding");
      else if (data.screen === "advice" && data.proposal_id) navigation.navigate("Advice", { id: data.proposal_id });
      else if (data.screen === "advice") navigation.navigate("ClientTabs", { screen: "AdviceTab" });
      else if (data.screen === "advisor") navigation.navigate("ClientTabs", { screen: "Adviser" });
      else if (data.screen === "recommendation" && data.proposal_id) navigation.navigate("Recommendation", { id: data.proposal_id });
      else if (data.screen === "workspace" && data.client_id) navigation.navigate("Workspace", { id: data.client_id });
      else if (data.screen === "my_clients") navigation.navigate("AdvisorTabs", { screen: "MyClients" });
      else if (data.screen === "requests") navigation.navigate("AdvisorTabs", { screen: "Requests" });
      else if (data.screen === "proposal" && data.proposal_id) navigation.navigate("ProposalReview", { id: data.proposal_id });
      else if (data.screen === "home") navigation.navigate("ClientTabs");
    });
    return () => sub.remove();
  }, []);

  if (!ready || !nav.loaded || nav.user !== userId) return <View style={{ flex: 1, backgroundColor: c.bg }}><Loading label="Starting" /></View>;
  if (session && locked) return <LockScreen />;

  const theme = dark ? { ...DarkTheme, colors: { ...DarkTheme.colors, background: c.bg, card: c.surface, primary: c.brand, text: c.ink, border: c.line } }
    : { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: c.bg, card: c.surface, primary: c.brand, text: c.ink, border: c.line } };
  const role = session?.user.role;

  return (
    <NavigationContainer ref={navigation} theme={theme} linking={session ? undefined : linking}
      key={userId ?? "signed-out"} initialState={session ? (nav.state as never) : undefined}
      onStateChange={(state) => { if (userId) void saveNavState(userId, state); }}>
      <StatusBar style={dark ? "light" : "dark"} />
      {!session ? (
        <Auth.Navigator screenOptions={header}>
          <Auth.Screen name="Welcome" component={Welcome} options={{ headerShown: false }} />
          <Auth.Screen name="SignIn" component={SignIn} options={{ title: "" }} />
          <Auth.Screen name="SignUp" component={SignUp} options={{ title: "" }} />
          <Auth.Screen name="Forgot" component={Forgot} options={{ title: "" }} />
          <Auth.Screen name="Reset" component={Reset} options={{ title: "" }} />
          <Auth.Screen name="AdviserApply" component={AdviserApply} options={{ title: "" }} />
          <Auth.Screen name="Invite" component={AcceptInvite} options={{ title: "" }} />
        </Auth.Navigator>
      ) : settingUp(session.user) ? (
        // Until onboarding is done there is no portfolio, advice, adviser or plan to show: only the set-up screens.
        <ClientNav.Navigator screenOptions={header} initialRouteName="Onboarding">
          <ClientNav.Screen name="Onboarding" component={OnboardingScreen} options={({ navigation: nav }) => ({
            title: "Set up your account",
            headerRight: () => (
              <Pressable onPress={() => nav.navigate("Account")} accessibilityRole="button" accessibilityLabel="Account" hitSlop={10}>
                <Ionicons name="person-circle-outline" size={26} color={c.ink2} />
              </Pressable>
            ),
          })} />
          <ClientNav.Screen name="ChooseAdviser" component={ChooseAdviserStepScreen} options={{ title: "Your adviser" }} />
          <ClientNav.Screen name="Account" component={AccountScreen} options={{ title: "Account" }} />
          <ClientNav.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: "" }} />
        </ClientNav.Navigator>
      ) : role === "client" ? (
        <ClientNav.Navigator screenOptions={header} initialRouteName={session.user.client_id ? "ClientTabs" : "ClientTabs"}>
          <ClientNav.Screen name="ClientTabs" component={ClientTabs} options={{ headerShown: false }} />
          <ClientNav.Screen name="Onboarding" component={OnboardingScreen} options={{ title: "Onboarding" }} />
          {/* Reached from Home before the dashboard; it has its own way on, so no back gesture. */}
          <ClientNav.Screen name="ChooseAdviser" component={ChooseAdviserStepScreen}
            options={{ title: "Your adviser", headerBackVisible: false, headerLeft: () => null, gestureEnabled: false }} />
          <ClientNav.Screen name="Advice" component={AdviceScreen} options={{ title: "Advice" }} />
          <ClientNav.Screen name="Holdings" component={HoldingsScreen} options={{ title: "Investments" }} />
          <ClientNav.Screen name="AddHolding" component={AddHoldingScreen} options={{ title: "Add a holding" }} />
          <ClientNav.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: "" }} />
        </ClientNav.Navigator>
      ) : role === "adviser" ? (
        <AdvisorNav.Navigator screenOptions={header}>
          <AdvisorNav.Screen name="AdvisorTabs" component={AdvisorTabs} options={{ headerShown: false }} />
          <AdvisorNav.Screen name="Workspace" component={WorkspaceScreen} options={{ title: "Client" }} />
          <AdvisorNav.Screen name="Recommendation" component={RecommendationScreen} options={{ title: "Recommendation" }} />
          <AdvisorNav.Screen name="PortfolioCheck" component={PortfolioCheckScreen} options={{ title: "Portfolio check" }} />
          <AdvisorNav.Screen name="Fees" component={AdvisorFeesScreen} options={{ title: "Fees" }} />
          <AdvisorNav.Screen name="AuditLedger" component={AdvisorAuditScreen} options={{ title: "Audit ledger" }} />
          <AdvisorNav.Screen name="Grievances" component={AdvisorGrievancesScreen} options={{ title: "Grievances" }} />
          <AdvisorNav.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: "" }} />
          <AdvisorNav.Screen name="TaxHarvest" options={{ title: "Tax harvesting" }}>
            {({ navigation: nav }) => <TaxHarvestScreen onOpenRecommendation={(id) => nav.navigate("Recommendation", { id })} onOpenClient={(id) => nav.navigate("Workspace", { id })} />}
          </AdvisorNav.Screen>
          <AdvisorNav.Screen name="Research" component={ResearchScreen} options={{ title: "Research" }} />
          <AdvisorNav.Screen name="Copilot" component={CopilotScreen} options={{ title: "Copilot" }} />
        </AdvisorNav.Navigator>
      ) : (
        <StaffNav.Navigator screenOptions={header}>
          <StaffNav.Screen name="StaffTabs" component={StaffTabs} options={{ headerShown: false }} />
          <StaffNav.Screen name="ProposalReview" component={ProposalReview} options={{ title: "Proposal" }} />
          <StaffNav.Screen name="ClientDetail" component={ClientDetailScreen} options={{ title: "Client" }} />
          <StaffNav.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: "" }} />
          <StaffNav.Screen name="FirmTax" options={{ title: "Tax harvesting" }}>
            {({ navigation: nav }) => <FirmTaxScreen onOpenProposal={(id) => nav.navigate("ProposalReview", { id })} />}
          </StaffNav.Screen>
          <StaffNav.Screen name="Research" component={ResearchScreen} options={{ title: "Research" }} />
          <StaffNav.Screen name="Agents" component={AgentsScreen} options={{ title: "Agents" }} />
          <StaffNav.Screen name="Copilot" component={CopilotScreen} options={{ title: "Copilot" }} />
          <StaffNav.Screen name="Compliance" component={ComplianceScreen} options={{ title: "Compliance" }} />
          <StaffNav.Screen name="Billing" component={BillingScreen} options={{ title: "Fees" }} />
          <StaffNav.Screen name="FirmAudit" component={FirmAuditScreen} options={{ title: "Audit ledger" }} />
          <StaffNav.Screen name="Team" component={TeamScreen} options={{ title: "Team" }} />
          <StaffNav.Screen name="Developer" component={DeveloperScreen} options={{ title: "Developer API" }} />
        </StaffNav.Navigator>
      )}
    </NavigationContainer>
  );
}

export default function App() {
  // The display face for titles and figures. Until it loads, the system face stands in; nothing waits for it.
  useFonts({ RozhaOne: require("./assets/fonts/RozhaOne-Regular.ttf") });
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <Root />
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
