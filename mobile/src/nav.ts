// Screen names and their parameters.
import type { NavigatorScreenParams } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";

export type AuthStack = {
  Welcome: undefined;
  SignIn: { portal?: "client" | "advisor" } | undefined;
  SignUp: undefined;
  Forgot: undefined;
  Reset: { token?: string };
  AdviserApply: undefined;
  Invite: { token?: string } | undefined;
};

export type ClientTabs = { Home: undefined; AdviceTab: undefined; Adviser: undefined; Plan: undefined; Account: undefined };

export type ClientStack = {
  ClientTabs: NavigatorScreenParams<ClientTabs> | undefined;
  Advice: { id: string };
  Onboarding: undefined;
  /** The adviser step between a finished set-up and the dashboard. */
  ChooseAdviser: undefined;
  /** focus "holdings" opens the screen at the holdings list instead of the top. */
  Holdings: { focus?: "holdings" } | undefined;
  AddHolding: undefined;
  ChangePassword: undefined;
  Account: undefined;
};

export type StaffStack = {
  StaffTabs: undefined;
  ProposalReview: { id: string };
  ClientDetail: { id: string };
  ChangePassword: undefined;
  FirmTax: undefined;
  Research: undefined;
  Agents: undefined;
  Copilot: undefined;
  Compliance: undefined;
  Billing: undefined;
  FirmAudit: undefined;
  Team: undefined;
  Developer: undefined;
};

export type AdvisorStack = {
  AdvisorTabs: undefined;
  Workspace: { id: string };
  Recommendation: { id: string };
  PortfolioCheck: undefined;
  Fees: undefined;
  AuditLedger: { client?: string } | undefined;
  Grievances: undefined;
  ChangePassword: undefined;
  TaxHarvest: undefined;
  Research: undefined;
  Copilot: undefined;
};

export type AuthProps<K extends keyof AuthStack> = NativeStackScreenProps<AuthStack, K>;
