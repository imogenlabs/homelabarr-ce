// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TwoFactorSettings } from "./TwoFactorSettings";
import { apiFetch } from "../lib/api";
import { isDemo } from "../lib/demo";
import { useNotifications } from "../contexts/NotificationContext";

vi.mock("../lib/api", () => ({ apiFetch: vi.fn() }));
vi.mock("../lib/demo", () => ({ isDemo: vi.fn() }));
vi.mock("../contexts/NotificationContext", () => ({ useNotifications: vi.fn() }));

// HLCE-428: two-factor sign-in is turned on and off from the account settings.

const success = vi.fn();
const error = vi.fn();
const onCodesShowing = vi.fn();
const CODES = Array.from({ length: 10 }, (_, i) => `code${i}`);
let answers: Record<string, { status?: number; body?: unknown }>;

beforeEach(() => {
  vi.clearAllMocks();
  answers = {
    "/auth/mfa": { body: { enabled: false, backup_codes_left: 0 } },
    "/auth/mfa/setup": { body: { qr: "data:image/png;base64,AA", uri: "otpauth://totp/HomelabARR:admin?secret=ABCD234&issuer=HomelabARR" } },
    "/auth/mfa/verify": { body: { enabled: true, backup_codes: CODES } },
    "/auth/mfa/disable": { body: { disabled: true } },
  };
  vi.mocked(isDemo).mockResolvedValue(false);
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    const { status = 200, body = {} } = answers[path];
    return { ok: status < 400, status, json: async () => body } as Response;
  });
  vi.mocked(useNotifications).mockReturnValue({ success, error } as unknown as ReturnType<typeof useNotifications>);
});
afterEach(() => vi.unstubAllGlobals());

const show = () => render(<TwoFactorSettings onCodesShowing={onCodesShowing} />);
const button = (name: string) => screen.getByRole("button", { name });
const sent = (path: string) => vi.mocked(apiFetch).mock.calls.filter(([p]) => p === path).map(([, init]) => init?.body);

async function reachCodes() {
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("button", { name: "Turn on" }));
  await user.type(await screen.findByLabelText("6-digit code from the app"), "123456");
  await user.click(button("Turn on"));
  await screen.findByText(/Save your backup codes/);
  return user;
}

describe("turning it on", () => {
  it("shows the QR code and the key, and waits for all six digits", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Turn on" }));
    expect(await screen.findByAltText(/QR code/)).toHaveAttribute("src", "data:image/png;base64,AA");
    expect(screen.getByText("ABCD234")).toBeInTheDocument();
    const field = screen.getByLabelText("6-digit code from the app");
    await user.type(field, "12a34");
    expect(field).toHaveValue("1234");
    expect(button("Turn on")).toBeDisabled();
    await user.click(button("Cancel"));
    expect(await screen.findByText("Two-factor sign-in is off")).toBeInTheDocument();
  });

  it("sends the code, shows every backup code, and only finishes once they are saved", async () => {
    const user = await reachCodes();
    expect(sent("/auth/mfa/verify")).toEqual([JSON.stringify({ code: "123456" })]);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(CODES);
    expect(onCodesShowing).toHaveBeenLastCalledWith(true);
    expect(button("Done")).toBeDisabled();
    await user.click(screen.getByLabelText("I have saved these codes"));
    await user.click(button("Done"));
    expect(screen.getByText("Two-factor sign-in is on")).toBeInTheDocument();
    expect(screen.getByText(/10 backup codes left/)).toBeInTheDocument();
    expect(onCodesShowing).toHaveBeenLastCalledWith(false);
  });

  it("locks the window before the server is asked, so the codes cannot be lost", async () => {
    let lockedWhenSent: unknown;
    const answer = vi.mocked(apiFetch).getMockImplementation()!;
    vi.mocked(apiFetch).mockImplementation((path, init) => {
      if (path === "/auth/mfa/verify") lockedWhenSent = onCodesShowing.mock.lastCall?.[0];
      return answer(path, init);
    });
    await reachCodes();
    expect(lockedWhenSent).toBe(true);
    expect(onCodesShowing).toHaveBeenLastCalledWith(true);
  });

  it("stays on the QR code when the code is wrong", async () => {
    answers["/auth/mfa/verify"] = { status: 400, body: { error: "Invalid code" } };
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Turn on" }));
    await user.type(await screen.findByLabelText("6-digit code from the app"), "000000");
    await user.click(button("Turn on"));
    expect(error).toHaveBeenCalledWith("Could not turn on two-factor", "Invalid code");
    expect(onCodesShowing).toHaveBeenLastCalledWith(false);
    expect(screen.getByAltText(/QR code/)).toBeInTheDocument();
  });

  it("asks the server on Cancel, in case it turned on but the answer was lost", async () => {
    answers["/auth/mfa/verify"] = { status: 502 };
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Turn on" }));
    await user.type(await screen.findByLabelText("6-digit code from the app"), "123456");
    await user.click(button("Turn on"));
    answers["/auth/mfa"] = { body: { enabled: true, backup_codes_left: 10 } };
    await user.click(button("Cancel"));
    expect(await screen.findByText("Two-factor sign-in is on")).toBeInTheDocument();
    expect(screen.getByText(/To get new ones/)).toBeInTheDocument();
  });

  it("copies the codes, offers a file, and says so when the browser refuses to copy", async () => {
    const user = await reachCodes();
    const writeText = vi.fn().mockRejectedValueOnce(new Error("not allowed")).mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await user.click(button("Copy"));
    expect(error).toHaveBeenCalledWith("Could not copy", expect.stringMatching(/Download/));
    await user.click(button("Copy"));
    expect(writeText).toHaveBeenLastCalledWith(CODES.join("\n"));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    const file = decodeURIComponent(screen.getByRole("link", { name: "Download" }).getAttribute("href")!);
    expect(file).toContain(CODES.join("\n"));
  });
});

describe("when it is on", () => {
  beforeEach(() => { answers["/auth/mfa"] = { body: { enabled: true, backup_codes_left: 1 } }; });

  it("says how many codes are left, and turns off with the password", async () => {
    const user = userEvent.setup();
    show();
    expect(await screen.findByText(/1 backup code left\. To get new ones/)).toBeInTheDocument();
    expect(button("Turn off")).toBeDisabled();
    await user.type(screen.getByLabelText(/Your password/), "pw");
    await user.click(button("Turn off"));
    expect(sent("/auth/mfa/disable")).toEqual([JSON.stringify({ password: "pw" })]);
    expect(await screen.findByText("Two-factor sign-in is off")).toBeInTheDocument();
    expect(success).toHaveBeenCalled();
  });

  it("stays on with a wrong password", async () => {
    answers["/auth/mfa/disable"] = { status: 401, body: { error: "Invalid password" } };
    const user = userEvent.setup();
    show();
    await user.type(await screen.findByLabelText(/Your password/), "nope");
    await user.click(button("Turn off"));
    expect(error).toHaveBeenCalledWith("Could not turn off two-factor", "Invalid password");
    expect(screen.getByText("Two-factor sign-in is on")).toBeInTheDocument();
  });
});

it("cannot be changed on the demo", async () => {
  vi.mocked(isDemo).mockResolvedValue(true);
  show();
  expect(await screen.findByText(/cannot be changed on the demo/)).toBeInTheDocument();
  expect(apiFetch).not.toHaveBeenCalled();
});

it("offers to try again when the settings cannot be read", async () => {
  answers["/auth/mfa"] = { status: 500 };
  const user = userEvent.setup();
  show();
  await screen.findByText("Could not read your two-factor settings.");
  answers["/auth/mfa"] = { body: { enabled: false } };
  await user.click(button("Try again"));
  expect(await screen.findByText("Two-factor sign-in is off")).toBeInTheDocument();
});
