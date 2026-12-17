import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import JobFiles from '../components/jobs/JobFiles';

// Drawings on a job order: everyone views them; operators download unless the
// uploader switched that off; supervisors of the line attach and allow.
const job = {
  id: 'JO-1', line: 'Machine Shop', status: 'open',
  files: [
    { id: 'f1', name: 'plate.dxf', size: 2048, by: 'Sup One', download: true },
    { id: 'f2', name: 'frame.pdf', size: 4096, by: 'Sup One', download: false },
    { id: 'f3', name: 'part.step', size: 4096, by: 'Sup One', download: true },
  ],
};
const data = (lines = []) => ({ manageLines: lines, openJobFile: vi.fn(), setJobFileAccess: vi.fn(async () => {}), attachJobFile: vi.fn(), removeJobFile: vi.fn() });

describe('job order drawings', () => {
  it('operators view every drawing the viewer opens and download only the allowed ones', () => {
    const d = data();
    render(<JobFiles job={job} jobData={d} compact />);
    expect(screen.getByText('View drawings (2)')).toBeInTheDocument();   // the STEP file is download only
    expect(screen.getAllByText('Download')).toHaveLength(2);             // not frame.pdf
    expect(screen.queryByText('+ Attach drawing')).toBeNull();
    expect(screen.queryByLabelText(/Remove/)).toBeNull();
    fireEvent.click(screen.getAllByText('Download')[0]);
    expect(d.openJobFile).toHaveBeenCalledWith('JO-1', job.files[0]);
  });

  it('the line supervisor attaches, downloads everything and switches downloads per file', async () => {
    const d = data(['Machine Shop']);
    render(<JobFiles job={job} jobData={d} />);
    expect(screen.getByText('+ Attach drawing')).toBeInTheDocument();
    expect(screen.getAllByText('Download')).toHaveLength(3);
    const boxes = screen.getAllByLabelText('Operators may download');
    expect(boxes).toHaveLength(4);   // the upload choice and one per file
    expect(boxes[2].checked).toBe(false);
    fireEvent.click(boxes[2]);
    await waitFor(() => expect(d.setJobFileAccess).toHaveBeenCalledWith('JO-1', 'f2', true));
  });
});
