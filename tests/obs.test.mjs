import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";


function storeHarness() {
  const source = readFileSync(new URL("../src/integrations/obs/ObsStudioStore.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { exports: {} };
  vm.runInNewContext(compiled, context, { filename: "ObsStudioStore.js" });
  const state = { connected: false, studioMode: false, previewScene: null, programScene: null };
  const calls = [];
  let client;
  const publish = patch => { Object.assign(state, patch); client.onStateChange?.({ ...state }); };
  client = {
    onStateChange: undefined, onSceneListChanged: undefined,
    async connect(url, password) { calls.push(["connect", url, password]); publish({ connected: true }); },
    disconnect() { publish({ connected: false, studioMode: false, previewScene: null, programScene: null }); },
    async refresh() { calls.push(["refresh"]); return { ...state }; },
    async scenes() { calls.push(["scenes"]); return ["Cena ao vivo", "Próxima cena"]; },
    async setStudioModeEnabled(enabled) { calls.push(["studio", enabled]); publish({ studioMode: enabled, ...(enabled ? {} : { previewScene: null }) }); },
    async setCurrentPreviewScene(sceneName) {
      if (!state.studioMode) throw new Error("Enable OBS Studio Mode before preparing Preview.");
      calls.push(["preview", sceneName]); publish({ previewScene: sceneName });
    },
    async setCurrentProgramScene(sceneName) { calls.push(["program", sceneName]); publish({ programScene: sceneName }); },
    async triggerStudioTransition() { calls.push(["take"]); publish({ programScene: state.previewScene }); },
  };
  return { store: new context.exports.ObsStudioStore(client), client, calls, resolveObsActionScene: context.exports.resolveObsActionScene };
}

function harness() {
  const sockets = [];
  class FakeWebSocket {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    constructor(url) { this.url = url; sockets.push(this); }
    send(value) { this.sent.push(JSON.parse(value)); }
    close() { this.readyState = 3; }
    emit(op, d) { return this.onmessage?.({ data: JSON.stringify({ op, d }) }); }
  }
  const source = readFileSync(new URL("../src/integrations/obs/ObsWebSocketClient.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { exports: {}, WebSocket: FakeWebSocket, URL, TextEncoder, setTimeout, clearTimeout, crypto: globalThis.crypto, btoa };
  vm.runInNewContext(compiled, context, { filename: "ObsWebSocketClient.js" });
  return { client: new context.exports.ObsWebSocketClient(), sockets };
}

test("OBS handshake and Preview/Program snapshot", async () => {
  const { client, sockets } = harness();
  const connection = client.connect("ws://127.0.0.1:4455");
  const socket = sockets[0];
  await socket.emit(0, { rpcVersion: 1 });
  assert.equal(socket.sent[0].op, 1);
  assert.ok(socket.sent[0].d.eventSubscriptions & (1 << 2));
  assert.ok(socket.sent[0].d.eventSubscriptions & (1 << 10));
  await socket.emit(2, { negotiatedRpcVersion: 1 });
  await connection;
  const refreshing = client.refresh();
  const first = socket.sent.find(x => x.d?.requestType === "GetStudioModeEnabled");
  const second = socket.sent.find(x => x.d?.requestType === "GetCurrentProgramScene");
  await socket.emit(7, { requestId: first.d.requestId, requestStatus: { result: true }, responseData: { studioModeEnabled: true } });
  await socket.emit(7, { requestId: second.d.requestId, requestStatus: { result: true }, responseData: { currentProgramSceneName: "Live" } });
  await Promise.resolve();
  const preview = socket.sent.find(x => x.d?.requestType === "GetCurrentPreviewScene");
  assert.ok(preview);
  await socket.emit(7, { requestId: preview.d.requestId, requestStatus: { result: true }, responseData: { currentPreviewSceneName: "Next" } });
  assert.equal((await refreshing).programScene, "Live");
  assert.equal(client.snapshot().previewScene, "Next");
  await socket.emit(5, { eventType: "CurrentProgramSceneChanged", eventData: { sceneName: "New Live" } });
  assert.equal(client.snapshot().programScene, "New Live");
  client.disconnect();
  assert.equal(client.snapshot().connected, false);
});

test("OBS remote scene control lists scenes and sends Preview, Program and Studio TAKE requests", async () => {
  const { client, sockets } = harness();
  const connection = client.connect("ws://127.0.0.1:4455");
  const socket = sockets[0];
  await socket.emit(0, { rpcVersion: 1 });
  await socket.emit(2, { negotiatedRpcVersion: 1 });
  await connection;

  const listing = client.scenes();
  const listRequest = socket.sent.at(-1);
  assert.equal(listRequest.d.requestType, "GetSceneList");
  await socket.emit(7, {
    requestId: listRequest.d.requestId,
    requestStatus: { result: true },
    responseData: { scenes: [{ sceneName: "Live" }, { sceneName: "Next" }, { sceneName: "" }] }
  });
  assert.equal((await listing).join("|"), "Live|Next");

  const respond = async (type, invoke) => {
    const pending = invoke();
    const request = socket.sent.at(-1);
    assert.equal(request.d.requestType, type);
    await socket.emit(7, {
      requestId: request.d.requestId,
      requestStatus: { result: true },
      responseData: {}
    });
    await pending;
  };

  await assert.rejects(client.setCurrentPreviewScene("Next"), /Studio Mode/);
  await respond("SetStudioModeEnabled", () => client.setStudioModeEnabled(true));
  await respond("SetCurrentPreviewScene", () => client.setCurrentPreviewScene("Next"));
  assert.equal(client.snapshot().previewScene, "Next");
  await respond("SetCurrentProgramScene", () => client.setCurrentProgramScene("Live"));
  assert.equal(client.snapshot().programScene, "Live");
  await respond("TriggerStudioModeTransition", () => client.triggerStudioTransition());
  client.disconnect();
});

test("OBS rejects URL credentials and rejects outstanding requests on disconnect", async () => {
  const { client, sockets } = harness();
  await assert.rejects(client.connect("ws://user:password@127.0.0.1:4455"));
  const connection = client.connect("ws://127.0.0.1:4455");
  const socket = sockets.at(-1);
  await socket.emit(0, { rpcVersion: 1 });
  await socket.emit(2, { negotiatedRpcVersion: 1 });
  await connection;
  const request = client.request("GetCurrentProgramScene");
  client.disconnect();
  await assert.rejects(request, /disconnected/);
});


test("OBS scene catalog change event notifies the UI without reconnecting", async () => {
  const { client, sockets } = harness();
  const connection = client.connect("ws://127.0.0.1:4455");
  const socket = sockets[0];
  await socket.emit(0, { rpcVersion: 1 });
  await socket.emit(2, { negotiatedRpcVersion: 1 });
  await connection;

  let changes = 0;
  client.onSceneListChanged = () => { changes++; };
  await socket.emit(5, { eventType: "SceneListChanged", eventData: {} });
  assert.equal(changes, 1);
  client.disconnect();
});

test("OBS Studio Mode events refresh Preview and ignore stale asynchronous scene responses", async () => {
  const { client, sockets } = harness();
  const connection = client.connect("ws://127.0.0.1:4455");
  const socket = sockets[0];
  await socket.emit(0, { rpcVersion: 1 });
  await socket.emit(2, { negotiatedRpcVersion: 1 });
  await connection;

  await socket.emit(5, {
    eventType: "CurrentPreviewSceneChanged",
    eventData: { sceneName: "Cena anterior" }
  });
  assert.equal(client.snapshot().previewScene, "Cena anterior");

  await socket.emit(5, {
    eventType: "StudioModeStateChanged",
    eventData: { studioModeEnabled: false }
  });
  assert.equal(client.snapshot().studioMode, false);
  assert.equal(client.snapshot().previewScene, null);

  await socket.emit(5, {
    eventType: "StudioModeStateChanged",
    eventData: { studioModeEnabled: true }
  });
  const previewRequest = socket.sent.at(-1);
  assert.equal(previewRequest.d.requestType, "GetCurrentPreviewScene");

  await socket.emit(5, {
    eventType: "CurrentPreviewSceneChanged",
    eventData: { sceneName: "Cena mais recente" }
  });
  await socket.emit(7, {
    requestId: previewRequest.d.requestId,
    requestStatus: { result: true },
    responseData: { currentPreviewSceneName: "Resposta antiga" }
  });
  assert.equal(client.snapshot().studioMode, true);
  assert.equal(client.snapshot().previewScene, "Cena mais recente");
  client.disconnect();
});


test("OBS refresh does not overwrite newer Preview and Program events with stale responses", async () => {
  const { client, sockets } = harness();
  const connection = client.connect("ws://127.0.0.1:4455");
  const socket = sockets[0];
  await socket.emit(0, { rpcVersion: 1 });
  await socket.emit(2, { negotiatedRpcVersion: 1 });
  await connection;
  const refreshing = client.refresh();
  const modeRequest = socket.sent.find(x => x.d?.requestType === "GetStudioModeEnabled");
  const programRequest = socket.sent.find(x => x.d?.requestType === "GetCurrentProgramScene");
  await socket.emit(5, { eventType: "CurrentProgramSceneChanged", eventData: { sceneName: "Programa atual" } });
  await socket.emit(5, { eventType: "CurrentPreviewSceneChanged", eventData: { sceneName: "Preview atual" } });
  await socket.emit(7, { requestId: modeRequest.d.requestId, requestStatus: { result: true }, responseData: { studioModeEnabled: true } });
  await socket.emit(7, { requestId: programRequest.d.requestId, requestStatus: { result: true }, responseData: { currentProgramSceneName: "Programa antigo" } });
  await Promise.resolve();
  const previewRequest = socket.sent.find(x => x.d?.requestType === "GetCurrentPreviewScene");
  await socket.emit(7, { requestId: previewRequest.d.requestId, requestStatus: { result: true }, responseData: { currentPreviewSceneName: "Preview antigo" } });
  const snapshot = await refreshing;
  assert.equal(snapshot.programScene, "Programa atual");
  assert.equal(snapshot.previewScene, "Preview atual");
  client.disconnect();
});

test("Shared OBS store routes main switcher CUT and TAKE to the connected OBS client", async () => {
  const { store, calls } = storeHarness();
  await store.connect("ws://127.0.0.1:4455");
  await store.setStudioMode(true);
  await store.take("Cena ao vivo", "cut");
  await store.take("Próxima cena", "auto", 750);
  assert.deepEqual(calls.filter(call => ["program", "preview", "take"].includes(call[0])), [
    ["program", "Cena ao vivo"], ["preview", "Próxima cena"], ["take"],
  ]);
  assert.equal(store.getSnapshot().programScene, "Próxima cena");
  assert.deepEqual(store.getSnapshot().scenes, ["Cena ao vivo", "Próxima cena"]);
});

test("OBS action target uses confirmed OBS Preview in Studio Mode and the selected scene without it", () => {
  const { resolveObsActionScene } = storeHarness();
  assert.equal(resolveObsActionScene(true, "Preview confirmado", "Seleção local antiga"), "Preview confirmado");
  assert.equal(resolveObsActionScene(true, null, "Seleção local antiga"), null);
  assert.equal(resolveObsActionScene(false, null, "Cena selecionada"), "Cena selecionada");
});

test("OBS panel and main switcher share one connection and remote scene state", () => {
  const panel = readFileSync(new URL("../src/components/pulse/ObsConnectionPanel.tsx", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const switcher = readFileSync(new URL("../src/components/pulse/Switcher.tsx", import.meta.url), "utf8");
  assert.ok(panel.includes("useObsStudio()"));
  assert.ok(panel.includes("obsStudioStore.connect(endpoint, secret)"));
  assert.ok(app.includes("obsScenes={obsStudio.scenes}"));
  assert.ok(app.includes("obsStudioMode={obsStudio.studioMode}"));
  assert.ok(app.includes("obsOperationBusy={obsStudio.busy}"));
  assert.ok(app.includes("obsTake={(scene, mode, durationMs) => obsStudioStore.take(scene, mode, durationMs)}"));
  assert.ok(app.includes("obsPrepare={scene => obsStudioStore.prepare(scene)}"));
  assert.ok(switcher.includes("const nativeMode = Boolean(nativeAdd) && !obsConnected"));
  assert.ok(switcher.includes("resolveObsActionScene(obsStudioMode, obsPreview || null, selectedObsScene)"));
  assert.ok(switcher.includes("const [obsSelectedSceneName, setObsSelectedSceneName] = useState<string | null>(null);"));
  assert.ok(switcher.includes("sources.find(source => source.name === obsSelectedSceneName)?.name ?? null"));
  assert.ok(switcher.includes("const remoteBusy = obsBusy || obsOperationBusy;"));
  assert.ok(switcher.includes("disabled={obsConnected && (!obsActionScene || remoteBusy)}"));
  assert.ok(switcher.includes("disabled={obsConnected && (!obsStudioMode || !obsActionScene || remoteBusy)}"));
  assert.ok(!switcher.includes("else if (obsTake && !obsBusy)"));
  assert.ok(switcher.includes("OBS STUDIO · REMOTO"));
  assert.ok(switcher.includes("disabled={obsConnected}"));
  assert.ok(switcher.includes("Ative o Studio Mode do OBS para executar TAKE."));
  assert.ok(switcher.includes("!obsConnected && nativeGetTransform"));
});

test("OBS 33.0.1 display interop passes the background color to both independent displays", () => {
  const smoke = readFileSync(new URL("./libobs_preview_cut_smoke.ps1", import.meta.url), "utf8");
  assert.ok(smoke.includes("delegate IntPtr DisplayCreate(ref DisplayInfo data,uint backgroundColor);"));
  assert.ok(smoke.includes("displayPreview=createDisplay(ref infoPreview,0);"));
  assert.ok(smoke.includes("displayProgram=createDisplay(ref infoProgram,0);"));
});

test("OBS 33.0.1 loads the required image-source and win-dshow core modules", () => {
  const smoke = readFileSync(new URL("./libobs_preview_cut_smoke.ps1", import.meta.url), "utf8");
  assert.ok(smoke.includes("struct RuntimeModuleInfo"));
  assert.ok(smoke.includes("struct ModuleFailureInfo"));
  assert.ok(smoke.includes('Get<LoadPlugins>(h,"obs_load_plugins")'));
  assert.ok(smoke.includes("type=1, // OBS_MODULE_TYPE_CORE"));
  assert.ok(smoke.includes('Path.Combine(root,"core","image-source","image-source.dll")'));
  assert.ok(smoke.includes('Path.Combine(root,"core","win-dshow","win-dshow.dll")'));
  assert.ok(smoke.includes('LoadCoreModule("image-source")'));
  assert.ok(smoke.includes('LoadCoreModule("win-dshow")'));
  assert.ok(smoke.includes('Console.WriteLine("Loaded OBS core module: "+moduleName);'));
  assert.ok(!smoke.includes('"obs_load_all_modules"'));
  assert.ok(!smoke.includes('"obs_load_core_modules"'));
});

test("OBS 33.0.1 loads win-dshow and inspects DirectShow device properties", () => {
  const smoke = readFileSync(new URL("./libobs_preview_cut_smoke.ps1", import.meta.url), "utf8");
  assert.ok(smoke.includes('Path.Combine(root,"core","win-dshow","win-dshow.dll")'));
  assert.ok(smoke.includes('LoadCoreModule("win-dshow")'));
  assert.ok(smoke.includes('sourceCreate("dshow_input","wMix DirectShow probe"'));
  assert.ok(smoke.includes('propertiesGet(dshowProperties,"video_device_id")'));
  assert.ok(smoke.includes("DirectShow video_device_id entries="));
  assert.ok(smoke.includes("No DirectShow cameras exposed by runner; plugin/source registration still validated."));
});

test("physical DirectShow capture is opt-in and exercises camera Preview to Program CUT", () => {
  const smoke = readFileSync(new URL("./libobs_preview_cut_smoke.ps1", import.meta.url), "utf8");
  const workflow = readFileSync(new URL("../.github/workflows/wmix-engine-validation.yml", import.meta.url), "utf8");
  assert.ok(smoke.includes("[switch]$CaptureCamera"));
  assert.ok(smoke.includes("[string]$CameraId = ''"));
  assert.ok(smoke.includes("throw '-CameraId requires -CaptureCamera.'"));
  assert.ok(smoke.includes("string requestedCameraId"));
  assert.ok(smoke.includes("requestedCameraFound"));
  assert.ok(smoke.includes("String.Equals(id,requestedCameraId,StringComparison.OrdinalIgnoreCase)"));
  assert.ok(smoke.includes("String.Equals(name,requestedCameraId,StringComparison.OrdinalIgnoreCase)"));
  assert.ok(smoke.includes("Requested DirectShow camera ID/name was not found:"));
  assert.ok(smoke.includes("[ObsDisplayProbe]::Run($ObsRoot,[bool]$CaptureCamera,$CameraId)"));
  assert.ok(smoke.includes("public static void Run(string root,bool captureCamera,string requestedCameraId)"));
  assert.ok(smoke.includes('SetUtf8String(captureSettings,"video_device_id",firstCameraId)'));
  assert.ok(smoke.includes('sourceUpdate(dshowSource,captureSettings)'));
  assert.ok(smoke.includes("currentPreviewSource=dshowSource;"));
  assert.ok(smoke.includes("cameraPreviewShowing=true;"));
  assert.ok(smoke.includes('Get<SourceDimension>(h,"obs_source_get_width")'));
  assert.ok(smoke.includes('Get<SourceDimension>(h,"obs_source_get_height")'));
  assert.ok(smoke.includes("currentProgramSource=dshowSource;"));
  assert.ok(smoke.includes("output(0,dshowSource);"));
  assert.ok(smoke.includes('Get<SourceGetOutput>(h,"obs_get_output_source")(0)'));
  assert.ok(smoke.includes("DirectShow Program CUT: frames="));
  assert.match(smoke,/output\(0,IntPtr\.Zero\);\s*connect\(IntPtr\.Zero,cameraCallback,IntPtr\.Zero\);/);
  assert.ok(smoke.includes("programAfterCut<=programBeforeCameraCut"));
  assert.ok(smoke.includes("disconnect(cameraCallback,IntPtr.Zero);"));
  assert.ok(!workflow.includes("-CaptureCamera"));
});

test("libobs smoke test registers the OBS binary DLL path and resolves the core layout", () => {
  const smoke = readFileSync(new URL("./libobs_preview_cut_smoke.ps1", import.meta.url), "utf8");
  assert.ok(smoke.includes("SetDefaultDllDirectories(0x1000)"));
  assert.ok(smoke.includes("AddDllDirectory(bin)"));
  assert.ok(smoke.includes("SetCurrentDirectoryW(bin)"));
  assert.ok(smoke.includes("RemoveDllDirectory(binCookie)"));
  assert.ok(smoke.includes('Path.Combine(root,"core","image-source","image-source.dll")'));
  assert.ok(!smoke.includes("obs-plugins"));
});

test("Windows engine workflow pins and executes the OBS 33.0.1 runtime smoke test", () => {
  const workflow = readFileSync(new URL("../.github/workflows/wmix-engine-validation.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes("libobs-runtime-smoke"));
  assert.ok(workflow.includes("OBS-Studio-33.0.1-Windows-x64.zip"));
  assert.ok(workflow.includes("tests/libobs_preview_cut_smoke.ps1"));
  assert.ok(workflow.includes("core\\win-dshow\\win-dshow.dll"));
  assert.ok(workflow.includes("DirectShow"));
});

test("libobs smoke test exercises independent Preview and Program displays with a synthetic CUT", () => {
  const smoke = readFileSync(new URL("./libobs_preview_cut_smoke.ps1", import.meta.url), "utf8");
  assert.ok(smoke.includes("var infoPreview=new DisplayInfo"));
  assert.ok(smoke.includes("var infoProgram=new DisplayInfo"));
  assert.ok(smoke.includes("displayPreview=createDisplay(ref infoPreview,0)"));
  assert.ok(smoke.includes("displayProgram=createDisplay(ref infoProgram,0)"));
  assert.ok(smoke.includes("currentProgramSource=previewSource;"));
  assert.ok(smoke.includes("output(0,previewSource);"));
  assert.ok(smoke.includes("Preview draw callbacks before/after CUT="));
  assert.ok(smoke.includes("Program draw callbacks before/after CUT="));
  assert.ok(smoke.includes("Program luma before/after CUT="));
  assert.ok(smoke.includes("destroyDisplay(displayProgram)"));
  assert.ok(smoke.includes("destroyDisplay(displayPreview)"));
});
