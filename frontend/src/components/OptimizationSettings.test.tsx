import {render, screen} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {describe, expect, it, vi} from "vitest";
import {OptimizationSettings, defaultOptimizationRequest} from "./OptimizationSettings";

describe("OptimizationSettings", () => {
  it("starts in the economic profile (test period) and exposes the other choices", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    expect(defaultOptimizationRequest()).toEqual({optimizationProfile: "ECONOMIC"});
    render(<OptimizationSettings value={defaultOptimizationRequest()} onChange={onChange} />);
    expect(screen.getByRole("radio", {name: /Econômico/})).toBeChecked();
    expect(screen.getByText("Configuração atual validada.")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", {name: /Normal/}));
    expect(onChange).toHaveBeenCalledWith({optimizationProfile: "NORMAL"});
    await user.click(screen.getByRole("radio", {name: /Conservador/}));
    expect(onChange).toHaveBeenCalledWith({optimizationProfile: "CONSERVATIVE"});
    await user.click(screen.getByRole("radio", {name: /Personalizado/}));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({optimizationProfile: "CUSTOM"}));
  });

  it("sends the comfort term only when the economic value changes", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<OptimizationSettings value={{optimizationProfile: "ECONOMIC"}} onChange={onChange} />);
    const input = screen.getByLabelText("Conforto (R$ por minuto de desvio)");
    expect(input).toHaveValue(0.2);
    await user.clear(input);
    await user.type(input, "0");
    expect(onChange).toHaveBeenLastCalledWith({optimizationProfile: "ECONOMIC", optimizationConfig: {comfortPerDetourMinute: 0}});
  });
});
