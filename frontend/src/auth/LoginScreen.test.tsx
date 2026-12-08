import {render, screen} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {describe, expect, it, vi} from "vitest";
import {LoginScreen} from "./LoginScreen";
import {AuthProvider, isDatabaseUnavailable} from "./AuthContext";
import {ApiError} from "../services/api";
import {friendlyApiError} from "../lib/messages";

describe("LoginScreen", () => {
  it("shows a database outage instead of the Google button, keeps guest mode and offers a retry", async () => {
    const onRetry = vi.fn();
    const onEnterGuest = vi.fn();
    render(<LoginScreen databaseUnavailable onRetry={onRetry} onEnterGuest={onEnterGuest} guestLoading={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Banco temporariamente indisponível");
    expect(screen.queryByText(/Login Google/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", {name: "Tentar novamente"}));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", {name: "Entrar como visitante"}));
    expect(onEnterGuest).toHaveBeenCalledTimes(1);
  });

  it("shows the normal login when the database is fine", () => {
    render(<AuthProvider><LoginScreen databaseUnavailable={false} onRetry={vi.fn()} onEnterGuest={vi.fn()} guestLoading={false} /></AuthProvider>);
    expect(screen.queryByText("Banco temporariamente indisponível")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Tentar novamente"})).not.toBeInTheDocument();
    expect(screen.getByRole("button", {name: "Entrar como visitante"})).toBeEnabled();
  });

  it("classifies the 503 code as a database outage, not a logout", () => {
    expect(isDatabaseUnavailable(new ApiError(503, "PRIVATE_API_UNAVAILABLE"))).toBe(true);
    expect(isDatabaseUnavailable(new ApiError(401, "UNAUTHENTICATED"))).toBe(false);
    expect(isDatabaseUnavailable(new ApiError(503, "AUTHENTICATION_UNAVAILABLE"))).toBe(false);
    expect(friendlyApiError("PRIVATE_API_UNAVAILABLE")).toMatch(/Banco temporariamente indisponível/);
  });
});
