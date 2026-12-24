import { useEffect, useState } from 'react';
import { Modal } from './Editors';
import { ContactFields, type Profile } from './ParticipantProfile';
import { Ratings } from './Members';
import { FoodSurvey } from './FoodSurvey';
import { foodTags, uid, type Participant, type Envelope, type AccountSession } from './types';
import { request, weight } from './utils';

type Item = {id:string; title:string; quantity:number; unit_weight_g:number|null; note:string};
type Details = Required<Pick<Participant,'gender'|'base_weight_g'|'preferences'|'preference_comment'|'exclusions'|'food_answers'>> & {
  version:number; profile:Profile; kit:{items:Item[]}; medical:Record<string,string>
};
type Account = {details:Details; questions:Record<string,string>};
const tabs=['Личные данные','Личные вещи','Питание','Меданкета'];

export function AccountProfile({session,data,close}:{session:AccountSession;data:Envelope|null;close:()=>void}) {
  const [account,set]=useState<Account>();
  const [tab,select]=useState(0);
  const [busy,working]=useState(false);
  const [dirty,change]=useState(false);
  const [error,fail]=useState('');
  const [saved,done]=useState(false);
  const [editing,edit]=useState(false);
  const [progress,count]=useState({answered:0,total:0});
  useEffect(()=>{
    let active=true;
    request<Account>('/account').then(a=>{if(active)set(a)}).catch(e=>{if(active)fail(e.message)});
    return ()=>{active=false};
  },[]);
  useEffect(()=>{
    const warn=(e:BeforeUnloadEvent)=>{if(dirty||editing)e.preventDefault()};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty,editing]);
  if(!account)return <Modal title="Мой профиль" close={close}>{error || 'Загрузка…'}</Modal>;
  const d=account.details;
  const items=d.kit.items;
  const self=data?.trip.participants.find(p=>p.id===data.access.participant_id);
  function patch(changes:Partial<Details>){
    set(a=>a&&({...a,details:{...a.details,...changes}}));change(true);done(false);fail('');
  }
  function update(id:string,changes:Partial<Item>){
    patch({kit:{items:items.map(i=>i.id===id?{...i,...changes}:i)}});
  }
  const exit=()=>{if(!busy && ((!dirty&&!editing)||window.confirm('Закрыть профиль без сохранения изменений?')))close()};
  async function importSection(){
    if(!data||!self||!account||!window.confirm('Заменить данные открытого раздела профиля своими данными из похода «'+data.trip.title+'»? Изменения вступят в силу после сохранения.'))return;
    working(true);fail('');
    try{
      if(tab===0 && self.profile)patch({profile:self.profile,base_weight_g:self.base_weight_g,gender:self.gender});
      if(tab===1){
        const {own}=await request<{own:{items:Item[]}|null}>('/trips/'+data.trip.id+'/personal-kit');
        if(!own)throw Error('Для этого выезда нет личного списка.');
        patch({kit:{items:own.items.filter(i=>!i.id.startsWith('required_')).map(({id,title,note,quantity,unit_weight_g})=>({id,title,note,quantity,unit_weight_g}))}});
      }
      if(tab===2)patch({food_answers:self.food_answers??{},preferences:self.preferences??[],preference_comment:self.preference_comment??'',exclusions:self.exclusions??[]});
      if(tab===3){
        const result=await request<{answers:Record<string,string>}>('/trips/'+(data.outings?.trip_id??data.trip.id)+'/medical/'+self.id);
        const answers=Object.fromEntries(Object.entries(result.answers).filter(([key])=>Object.hasOwn(account.questions,key)));
        if(!Object.keys(answers).length)throw Error('В походе пока нет ответов на стандартные вопросы.');
        patch({medical:answers});
      }
    }catch(e){fail((e as Error).message)}finally{working(false)}
  }
  return <Modal title={'Мой профиль · '+session.user.name} wide close={exit}>
    <form className="account-form" onSubmit={async e=>{
      e.preventDefault();if(busy||editing)return;
      working(true);fail('');
      try{
        const result=await request<{version:number}>('/account','PUT',d);
        set(a=>a&&({...a,details:{...a.details,version:result.version}}));change(false);done(true);
      }catch(e){fail((e as Error).message)}finally{working(false)}
    }}>
      <div className="segmented" aria-label="Разделы профиля">{tabs.map((label,i)=><button type="button" key={label} disabled={busy||editing} aria-pressed={tab===i} className={tab===i?'selected':''} onClick={()=>select(i)}>{label}</button>)}</div>
      <div className="profile-scroll" key={tab}><fieldset disabled={busy} className="form-fields account-content">
        <p>{[
          'Контакты увидит руководитель при создании похода или вступлении в группу. Уже созданные походы сохраняют свои данные.',
          'В новых походах список появится без отметок о сборе. Обязательные вещи руководителя добавляются отдельно.',
          'В новых походах ответы появятся как черновик. Отправьте его после проверки в разделе «Предпочтения».',
          'Ответы хранятся только в вашем аккаунте. В меданкете похода их можно подставить в черновик и отправить отдельно. Здесь сохраняются только стандартные вопросы.'
        ][tab]}</p>
        {self && <button type="button" className="button secondary" disabled={editing} onClick={importSection}>Загрузить мои данные из «{data?.trip.title}»</button>}
        {tab===0 && <>
          <ContactFields profile={d.profile} email={session.user.email} editable setProfile={profile=>patch({profile})}/>
          <div className="form-row"><label>Пол<select value={d.gender} onChange={e=>patch({gender:e.target.value as Details['gender']})}><option value="unspecified">Не указан</option><option value="female">Женский</option><option value="male">Мужской</option></select></label>
          <label>Личные вещи и вода, г<input type="number" min={0} max={100000} required value={d.base_weight_g} onChange={e=>patch({base_weight_g:Number(e.target.value)})}/></label></div>
        </>}
        {tab===1 && <>
          <div className="toolbar"><strong>Всего · {weight(items.reduce((n,i)=>n+i.quantity*(i.unit_weight_g??0),0))}</strong>
          <span>Без веса · {items.filter(i=>i.unit_weight_g==null).length}</span>
          <button type="button" disabled={items.length>=120} className="button secondary" onClick={()=>patch({kit:{items:[{id:uid(),title:'',note:'',quantity:1,unit_weight_g:null},...items]}})}>Добавить вещь</button></div>
          <div className="account-kit">{items.map(i=><div key={i.id}>
            <label>Вещь<input required maxLength={120} value={i.title} onChange={e=>update(i.id,{title:e.target.value})}/></label>
            <label>Шт.<input required type="number" min={1} max={999} value={i.quantity} onChange={e=>update(i.id,{quantity:Number(e.target.value)})}/></label>
            <label>Вес ед., г<input type="number" min={0} max={100000} value={i.unit_weight_g??''} onChange={e=>update(i.id,{unit_weight_g:e.target.value?Number(e.target.value):null})}/></label>
            <label>Заметка<input maxLength={500} value={i.note} onChange={e=>update(i.id,{note:e.target.value})}/></label>
            <button type="button" className="button secondary" aria-label={'Убрать '+i.title} onClick={()=>patch({kit:{items:items.filter(row=>row.id!==i.id)}})}>Убрать</button>
          </div>)}</div>
        </>}
        {tab===2 && <>
          <strong>Исключить из меню</strong><div className="choice-chips">{foodTags.map(tag=><label className="choice" key={tag}><input type="checkbox" checked={d.exclusions.includes(tag)} onChange={e=>patch({exclusions:e.target.checked?[...d.exclusions,tag]:d.exclusions.filter(t=>t!==tag)})}/>{tag}</label>)}</div>
          <FoodSurvey answers={d.food_answers} update={food_answers=>patch({food_answers})} onProgress={count} onEditorActive={edit}/>
          <Ratings draft={d} update={patch}/>
        </>}
        {tab===3 && Object.entries(account.questions).map(([id,title])=><label key={id}>{title}<textarea rows={2} maxLength={4000} value={d.medical[id]??''} onChange={e=>patch({medical:{...d.medical,[id]:e.target.value}})}/></label>)}
      </fieldset></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="modal-actions"><span role="status">{saved?'Профиль сохранён':dirty?'Есть изменения':''} {tab===2 && 'Ответов '+progress.answered+' из '+progress.total}</span>
        <button type="button" className="button secondary" onClick={exit}>Закрыть</button>
        <button className="button primary" disabled={!dirty||busy||editing}>Сохранить профиль</button></div>
    </form>
  </Modal>;
}
