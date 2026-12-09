import {useState} from "react";
import type {EconomicConfigInput, OptimizationConfigInput, OptimizationProfile, OptimizationRequestConfig} from "../types/api";

/** Profile preselected on every screen (signed-in and guest). Test period: Econômico. */
export const DEFAULT_OPTIMIZATION_PROFILE: OptimizationProfile = "ECONOMIC";
/** Same default as the server (ECONOMIC_OPTIMIZATION_CONFIG). */
export const DEFAULT_COMFORT_PER_DETOUR_MINUTE = 0.2;

export function profileLabel(profile: OptimizationProfile): string {
  return profile === "ECONOMIC" ? "Econômico" : profile === "CONSERVATIVE" ? "Conservador" : profile === "CUSTOM" ? "Personalizado" : "Normal";
}

function isCustomInput(config: OptimizationRequestConfig["optimizationConfig"]): config is OptimizationConfigInput {
  return config !== undefined && "minimumCompatibilityScore" in config;
}

function isEconomicInput(config: OptimizationRequestConfig["optimizationConfig"]): config is EconomicConfigInput {
  return config !== undefined && "comfortPerDetourMinute" in config;
}

const DEFAULT_CUSTOM: OptimizationConfigInput = {
  minimumCompatibilityScore: 35,
  maxDirectionDifference: 90,
  maxProximityKm: 10,
  maxDistanceDifferenceKm: 20,
  maxAverageExtraDurationMinutes: 20,
  maxExtraDurationMinutes: 30,
};

export function defaultOptimizationRequest(): OptimizationRequestConfig {
  return {optimizationProfile: DEFAULT_OPTIMIZATION_PROFILE};
}

export function optimizationConfigError(value: OptimizationRequestConfig): string | undefined {
  if (value.optimizationProfile === "ECONOMIC" && isEconomicInput(value.optimizationConfig)) {
    const comfort = value.optimizationConfig.comfortPerDetourMinute;
    return Number.isFinite(comfort) && comfort >= 0 && comfort <= 5 ? undefined : "O conforto deve ficar entre R$ 0 e R$ 5 por minuto.";
  }
  if (value.optimizationProfile !== "CUSTOM" || !isCustomInput(value.optimizationConfig)) return undefined;
  const c = value.optimizationConfig;
  if (![c.minimumCompatibilityScore, c.maxDirectionDifference, c.maxProximityKm, c.maxDistanceDifferenceKm, c.maxAverageExtraDurationMinutes, c.maxExtraDurationMinutes].every(Number.isFinite)) return "Preencha todos os valores da configuração personalizada.";
  if (c.maxExtraDurationMinutes < c.maxAverageExtraDurationMinutes) return "O maior desvio deve ser igual ou maior que o desvio médio.";
  if (c.minimumCompatibilityScore < 0 || c.minimumCompatibilityScore > 100 || c.maxDirectionDifference < 10 || c.maxDirectionDifference > 180 || c.maxProximityKm < 1 || c.maxProximityKm > 30 || c.maxDistanceDifferenceKm < 1 || c.maxDistanceDifferenceKm > 50 || c.maxAverageExtraDurationMinutes < 5 || c.maxAverageExtraDurationMinutes > 60 || c.maxExtraDurationMinutes < 5 || c.maxExtraDurationMinutes > 90) return "Revise os limites permitidos para a configuração personalizada.";
  return undefined;
}

export function OptimizationSettings({value, onChange, disabled = false}: {value: OptimizationRequestConfig; onChange: (value: OptimizationRequestConfig) => void; disabled?: boolean}) {
  const [custom, setCustom] = useState<OptimizationConfigInput>(isCustomInput(value.optimizationConfig) ? value.optimizationConfig : DEFAULT_CUSTOM);
  const [comfort, setComfort] = useState<number>(isEconomicInput(value.optimizationConfig) ? value.optimizationConfig.comfortPerDetourMinute : DEFAULT_COMFORT_PER_DETOUR_MINUTE);
  const updateProfile = (optimizationProfile: OptimizationProfile) => {
    if (optimizationProfile === "CUSTOM") onChange({optimizationProfile, optimizationConfig: custom});
    else if (optimizationProfile === "ECONOMIC" && comfort !== DEFAULT_COMFORT_PER_DETOUR_MINUTE) onChange({optimizationProfile, optimizationConfig: {comfortPerDetourMinute: comfort}});
    else onChange({optimizationProfile});
  };
  const updateComfort = (raw: string) => {
    const next = Number(raw);
    setComfort(next);
    onChange({optimizationProfile: "ECONOMIC", optimizationConfig: {comfortPerDetourMinute: next}});
  };
  const updateCustom = (key: keyof OptimizationConfigInput, raw: string) => {
    const next = {...custom, [key]: Number(raw)};
    setCustom(next);
    onChange({optimizationProfile: "CUSTOM", optimizationConfig: next});
  };
  const profileName = profileLabel(value.optimizationProfile);
  // Collapsed by default: the result, not the configuration, is what a first visit should see.
  return <details className="optimization-settings">
    <summary className="optimization-summary"><span id="optimization-settings-title" className="section-title">Perfil da otimização</span><span className="optimization-current">{profileName}</span></summary>
    <p className="section-note optimization-intro">Escolha como os grupos são formados nesta execução.</p>
    <div className="optimization-profile-options" role="radiogroup" aria-label="Perfil da otimização">
      <label className="optimization-profile-option"><input type="radio" name="optimization-profile" checked={value.optimizationProfile === "ECONOMIC"} disabled={disabled} onChange={() => updateProfile("ECONOMIC")} /><span><strong>Econômico <em>Em teste</em></strong><small>Menor custo estimado de Uber, sem passar de 15 min de desvio.</small></span></label>
      <label className="optimization-profile-option"><input type="radio" name="optimization-profile" checked={value.optimizationProfile === "NORMAL"} disabled={disabled} onChange={() => updateProfile("NORMAL")} /><span><strong>Normal</strong><small>Configuração atual validada.</small></span></label>
      <label className="optimization-profile-option"><input type="radio" name="optimization-profile" checked={value.optimizationProfile === "CONSERVATIVE"} disabled={disabled} onChange={() => updateProfile("CONSERVATIVE")} /><span><strong>Conservador <em>Experimental</em></strong><small>Usa limites mais restritivos para formar grupos.</small></span></label>
      <label className="optimization-profile-option"><input type="radio" name="optimization-profile" checked={value.optimizationProfile === "CUSTOM"} disabled={disabled} onChange={() => updateProfile("CUSTOM")} /><span><strong>Personalizado</strong><small>Defina os limites desta execução.</small></span></label>
    </div>
    {value.optimizationProfile === "ECONOMIC" && <div className="optimization-custom-grid">
      <label className="form-field"><span className="form-label">Conforto (R$ por minuto de desvio)</span><input className="form-input" type="number" min={0} max={5} step={0.05} value={comfort} disabled={disabled} onChange={(event) => updateComfort(event.target.value)} /></label>
      <span className="section-note">0 = o mais barato possível. Valores maiores trocam alguns reais por desvios menores.</span>
      {optimizationConfigError(value) && <p className="form-error" role="alert">{optimizationConfigError(value)}</p>}
    </div>}
    {value.optimizationProfile === "CUSTOM" && <div className="optimization-custom-grid">
      {([ ["minimumCompatibilityScore", "Score mínimo", 0, 100, ""], ["maxDirectionDifference", "Direção máxima", 10, 180, "°"], ["maxProximityKm", "Proximidade máxima", 1, 30, "km"], ["maxDistanceDifferenceKm", "Diferença de distância", 1, 50, "km"], ["maxAverageExtraDurationMinutes", "Desvio médio máximo", 5, 60, "min"], ["maxExtraDurationMinutes", "Maior desvio máximo", 5, 90, "min"]] as const).map(([key, label, min, max, suffix]) => <label className="form-field" key={key}><span className="form-label">{label}{suffix ? ` (${suffix})` : ""}</span><input className="form-input" type="number" min={min} max={max} step="any" value={custom[key]} disabled={disabled} onChange={(event) => updateCustom(key, event.target.value)} /></label>)}
      <div className="optimization-custom-actions"><button type="button" className="button button-quiet" disabled={disabled} onClick={() => {setCustom(DEFAULT_CUSTOM); onChange({optimizationProfile: "NORMAL"});}}>Restaurar Normal</button><span className="section-note">O maior desvio deve ser igual ou maior que o desvio médio.</span></div>
      {optimizationConfigError(value) && <p className="form-error" role="alert">{optimizationConfigError(value)}</p>}
    </div>}
  </details>;
}
