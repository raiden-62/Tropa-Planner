import { useState } from 'react';
import { Modal } from './Editors';
import { cellKey } from './gridModel';
import type { CellEdit } from './gridModel';
import type { GearConflict } from './gearConflict';

export function GearConflictDialog({ conflicts, onApply, onClose }: {
  conflicts: GearConflict[]; onApply: (edits: CellEdit[]) => void; onClose: () => void;
}) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const ready = conflicts.every(change => change.issue || choices[cellKey(change)]);

  return <Modal title="Изменения в снаряжении" close={onClose} wide>
    <p className="modal-intro">Другой участник изменил эти ячейки. Выберите значение для каждой строки.</p>
    <div className="table-scroll"><table>
      <thead><tr><th>Ячейка</th><th>Было</th><th>Ваше</th><th>На сервере</th><th>Оставить</th></tr></thead>
      <tbody>{conflicts.map(change => {
        const key = cellKey(change);
        return <tr key={key}>
          <th scope="row">{change.title}</th><td>{change.originalText}</td><td>{change.mineText}</td><td>{change.serverText}</td>
          <td>{change.issue ?? <select aria-label={`Оставить значение: ${change.title}`} value={choices[key] ?? ''}
            onChange={event => setChoices(previous => ({ ...previous, [key]: event.target.value }))}>
            <option value="">Выберите</option><option value="server">На сервере</option><option value="mine">Моё</option>
          </select>}</td>
        </tr>;
      })}</tbody>
    </table></div>
    <div className="modal-actions">
      <button className="button secondary" onClick={onClose}>Вернуться к черновику</button>
      <button className="button primary" disabled={!ready} onClick={() => onApply(conflicts
        .filter(change => !change.issue && choices[cellKey(change)] === 'mine')
        .map(({ rowId, columnId, value }) => ({ rowId, columnId, value })))}>Применить выбор</button>
    </div>
  </Modal>;
}
