import type { Meta } from "@storybook/react-vite";
import { email } from "./email";

const meta = {
  title: "Email/Account",
  tags: ["long-text"],
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;

export const VerifyEmail = email("verify_email");
export const VerifyEmailSelfHosted = email("verify_email-self-hosted");
export const PasswordReset = email("password_reset");
export const EmailChangeCode = email("email_change_code");
export const EmailChangeLink = email("email_change_link");
export const SignInCode = email("sign_in_code");
export const NewSignIn = email("new_sign_in");
export const TwoStepCode = email("two_step_code");
export const TwoStepOn = email("two_step");
export const TwoStepTurningOff = email("two_step-ending");
export const TwoStepLocked = email("two_step-locked");
export const TwoStepProviderLinked = email("two_step-provider");
export const EmailChanged = email("email_changed");
export const GithubLinked = email("github_linked");
export const GoogleLinked = email("google_linked");
export const AppConnected = email("app_connected");
export const DeletionCode = email("deletion_code");
export const DeletionCodeWorkspace = email("deletion_code-workspace");
export const AccountDeleting = email("account_deleting");
export const AccountDeleted = email("account_deleted");
export const AccountDeletedManyWorkspaces = email("account_deleted-many");
