import { useEffect, useState } from "react";
import { obsStudioStore, useObsStudio } from "../../integrations/obs/useObsStudio";
export function ObsConnectionPanel() {
  const state = useObsStudio();
  const [endpoint, setEndpoint] = useState("ws://127.0.0.1:4455");
  const [password, setPassword] = useState("");
  const [selectedScene, setSelectedScene] = useState("");
  useEffect(() => {
    if (state.scenes.length === 0) { setSelectedScene(""); return; }
    setSelectedScene(current => {
      if (state.scenes.includes(current)) return current;
      const preferred = state.previewScene ?? state.programScene;
      return preferred && state.scenes.includes(preferred) ? preferred : state.scenes[0] ?? "";
    });
  }, [state.scenes, state.previewScene, state.programScene]);
  function runAction(action: () => Promise<unknown>) { void action().catch(() => undefined); }
  function connect() {
    const secret = password;
    setPassword("");
    runAction(() => obsStudioStore.connect(endpoint, secret));
  }
  return <section aria-label="Conexão opcional OBS Studio" className="rounded-lg border border-border bg-card p-3 text-foreground shadow-sm">
    <div className="mb-2 flex items-center justify-between gap-2">
      <strong className="text-xs">OBS Studio · controle remoto</strong>
      <div className="flex items-center gap-2">
        {state.connected && <span className={`rounded px-2 py-0.5 text-[10px] ${state.studioMode ? "bg-green-500/10 text-green-500" : "bg-muted text-muted-foreground"}`}>{state.studioMode ? "Studio Mode ativo" : "Studio Mode inativo"}</span>}
        <span role="status" className={`text-xs ${state.connected ? "text-green-500" : "text-muted-foreground"}`}>{state.connected ? "Conectado" : "Desconectado"}</span>
      </div>
    </div>
    <p className="mb-2 text-[11px] text-muted-foreground">O painel e o switcher principal compartilham esta sessão OBS. Os monitores identificam as cenas remotas, mas ainda não recebem os quadros de vídeo do OBS.</p>
    {!state.connected ? <div className="flex flex-wrap gap-2">
      <input aria-label="Endereço OBS WebSocket" value={endpoint} onChange={event => setEndpoint(event.target.value)} className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-xs" />
      <input aria-label="Senha OBS WebSocket" type="password" autoComplete="off" placeholder="Senha OBS" value={password} onChange={event => setPassword(event.target.value)} className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-xs" />
      <button type="button" disabled={state.busy} onClick={connect} className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground disabled:opacity-50">{state.busy ? "Conectando…" : "Conectar"}</button>
    </div> : <>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded border border-border p-2"><span className="block text-muted-foreground">OBS PREVIEW</span><strong>{state.studioMode ? state.previewScene ?? "Sem cena" : "Studio Mode desligado"}</strong></div>
        <div className="rounded border border-border p-2"><span className="block text-muted-foreground">OBS PROGRAM</span><strong>{state.programScene ?? "Sem cena"}</strong></div>
      </div>
      <label className="mt-3 block space-y-1 text-xs">Cena para controle remoto
        <select aria-label="Cena OBS para controle remoto" value={selectedScene} onChange={event => setSelectedScene(event.target.value)} disabled={state.busy || state.scenes.length === 0} className="w-full rounded border border-border bg-background px-2 py-2 disabled:opacity-50">
          {state.scenes.length === 0 ? <option value="">Nenhuma cena encontrada</option> : state.scenes.map(scene => <option key={scene} value={scene}>{scene}</option>)}
        </select>
      </label>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" disabled={state.busy || !selectedScene || !state.studioMode} onClick={() => runAction(() => obsStudioStore.prepare(selectedScene))} className="rounded border border-border px-2 py-2 text-xs disabled:opacity-40">Preparar Preview</button>
        <button type="button" disabled={state.busy || !selectedScene} onClick={() => runAction(() => obsStudioStore.take(selectedScene, "cut"))} className="rounded bg-primary px-2 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40">CUT → Program</button>
        <button type="button" disabled={state.busy || !selectedScene || !state.studioMode} onClick={() => runAction(() => obsStudioStore.take(selectedScene, "auto"))} className="col-span-2 rounded border border-primary/50 bg-primary/10 px-2 py-2 text-xs font-semibold text-foreground disabled:opacity-40">TAKE → Program · transição selecionada no OBS</button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={state.busy} onClick={() => runAction(() => obsStudioStore.setStudioMode(!state.studioMode))} className="rounded border border-border px-2 py-1 text-xs disabled:opacity-50">{state.studioMode ? "Desativar Studio Mode" : "Ativar Studio Mode"}</button>
        <button type="button" disabled={state.busy} onClick={() => runAction(() => obsStudioStore.refresh())} className="rounded border border-border px-2 py-1 text-xs disabled:opacity-50">Atualizar</button>
        <button type="button" disabled={state.busy} onClick={() => obsStudioStore.disconnect()} className="rounded border border-border px-2 py-1 text-xs disabled:opacity-50">Desconectar</button>
      </div>
    </>}
    {state.error && <p role="alert" className="mt-2 text-xs text-red-500">{state.error}</p>}
  </section>;
}
