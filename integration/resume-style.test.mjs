import {test} from 'node:test'
import assert from 'node:assert/strict'
import {resumePlan} from './resume-style.mjs'
const ready={role:'scene',completed:'2027-01-02'}
const failed={role:'character',failureType:'submission'}
const prev={run:'100',failure:'interrupted',script:'一场戏',inventoryComplete:true,assets:[ready,failed]}
test('preserve finished slots and only retry the specifically authorized failure once',()=>{
  assert.deepEqual(resumePlan(prev,{run:'100'}),{ready:[ready],roles:['prop']})
  const plan={run:'100',retry:'character'}
  assert.deepEqual(resumePlan(prev,plan).roles,['character','prop'])
  assert.deepEqual(resumePlan({...prev,previous:[prev]},plan).roles,['prop'])
  assert.equal(resumePlan({...prev,complete:true},plan),null)
  assert.equal(resumePlan(prev,{...plan,run:'101'}),null)
  for(const failureType of ['submission_unknown','delivery_failed','remote-task',undefined]){
    assert.deepEqual(resumePlan({...prev,assets:[ready,{...failed,failureType}]},plan).roles,['prop'])
  }
})
