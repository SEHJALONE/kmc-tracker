// Parses DXF files off the main thread so the screen does not freeze.
import { DxfViewer } from 'dxf-viewer';

DxfViewer.SetupWorker();
