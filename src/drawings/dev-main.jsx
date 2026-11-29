import { createRoot } from 'react-dom/client';
import '../index.css';
import '../styles/design.css';
import DrawingLibrary from './DrawingLibrary';
import TaskDrawings from './TaskDrawings';

// Local test page (not in the production build). ?task&project=..&station=..
// shows what someone running a task sees; otherwise the CAD Engineer's page.
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = 'dark';
createRoot(document.getElementById('root')).render(query.has('task')
  ? <TaskDrawings task={{ project: query.get('project'), stationCode: query.get('station'), busModel: query.get('model') || '' }} />
  : <DrawingLibrary userName="local-test" catalog={{ projects: [{ name: '100 Bus Project' }] }} theme="dark" />);
