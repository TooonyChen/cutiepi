// 设置 > 语音 on a daemon from before speech to text.
import { mountApp } from "./appHarness";

mountApp({ settings: "voice", setup: (daemon) => (daemon.state.noVoice = true) });
