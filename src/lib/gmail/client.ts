import { auth, gmail } from "@googleapis/gmail";

/** Build the Gmail REST client used by sync, diagnostics and repair scripts. */
export function createGmailApi(refreshToken: string) {
  const oauth = new auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  oauth.setCredentials({ refresh_token: refreshToken });
  return gmail({ version: "v1", auth: oauth });
}
