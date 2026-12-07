import { createInitialState } from './store.js';
import { initController } from './controller.js';
import { initStage } from './stage.js';

const params = new URLSearchParams(window.location.search);
const isStageMode = params.get('mode') === 'stage';
const initialState = createInitialState();

if (isStageMode) {
  document.title = 'ezprompt — 송출 화면';
  initStage(initialState);
} else {
  initController(initialState);
}
