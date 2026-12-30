"""Budgeted propose/evaluate/feedback loop; every trial remains independently recorded."""
import json
import threading
import time

from .store import now


class Laboratory:
    def __init__(self, runner):
        self.runner, self.store = runner, runner.store
        self.lock = threading.RLock()
        self.active = None
        self.cancelled = set()
        for loop in self.store.all('loop'):
            if loop['status'] == 'running':
                self.store.update('loop',loop['id'],status='interrupted',finished_at=now())

    def start(self, candidate_id, iterations=3):
        if type(iterations) is not int or not 1 <= iterations <= 3:
            raise ValueError('自动实验预算为 1–3 轮')
        health = getattr(self.runner,'health',None)
        if health:
            health.require_usable('gpt-6.1')
        candidate = self.store.get('candidate',candidate_id)
        if not candidate or '算子优化' not in candidate.get('screening',{}).get('categories',[]):
            raise ValueError('当前自动实验仅支持算子方向的 RMSNorm 受限适配器')
        if candidate.get('screening',{}).get('gates'):
            raise ValueError('该候选存在筛选门禁，请先解决资源或许可证问题')
        with self.lock:
            if self.active:
                raise ValueError('已有自动实验循环在执行')
            loop={'id':self.store.id('loop'),'candidate_id':candidate_id,'candidate_snapshot':candidate,
                  'created_at':now(),'status':'running','iterations':iterations,'trials':[],
                  'model':'gpt-6.1','adapter':'rmsnorm-dsl-v1','best_run':None,'best_speedup':None,
                  'notice':'有限算子实验，不等于关联上游完整迁移。所有结果 recorded，需人工审阅。'}
            self.active=loop['id'];self.store.put('loop',loop)
            threading.Thread(target=self._run,args=(loop,),daemon=True).start()
            return loop

    def cancel(self, identity):
        loop=self.store.get('loop',identity)
        if not loop:
            raise ValueError('自动实验不存在')
        self.cancelled.add(identity)
        if loop.get('current_run'):
            self.runner.cancel(loop['current_run'])
        return self.store.get('loop',identity)

    def wait(self, loop, run):
        self.store.update('loop',loop['id'],current_run=run['id'])
        while True:
            if loop['id'] in self.cancelled:
                self.runner.cancel(run['id'])
            current=self.store.get('run',run['id'])
            if current['status'] not in ['queued','running']:
                return current
            time.sleep(.5)

    def _run(self, loop):
        trials, seen, tried, best, feedback, parent = [],set(),[],None,'',None
        try:
            for iteration in range(loop['iterations']):
                if loop['id'] in self.cancelled:
                    break
                plan=self.runner.submit({'mode':'agent_rmsnorm','method':'rmsnorm','candidate_id':loop['candidate_id'],
                     'title':f'自动实验 {iteration+1} · RMSNorm 提案','objective':loop['notice'],
                     'parent_id':parent,'repair_context':feedback})
                plan=self.wait(loop,plan)
                trial={'iteration':iteration+1,'proposal_run':plan['id'],'status':plan['status']}
                trials.append(trial);self.store.update('loop',loop['id'],trials=trials)
                if plan['status'] != 'completed':
                    self.store.update('loop',loop['id'],status='cancelled' if loop['id'] in self.cancelled else 'blocked',
                                      error=plan.get('error'),finished_at=now());return
                digest=plan['result']['candidate_hash']
                if digest in seen:
                    trial['status']='duplicate';feedback='重复配置，未再评测。已评测配置（不得重复）：'+json.dumps(tried);self.store.update('loop',loop['id'],trials=trials)
                    parent=plan['id'];continue
                seen.add(digest);tried.append(((plan['result'].get('proposal') or {}).get('config')))
                evaluation=self.runner.submit({'mode':'gpu_candidate','method':'rmsnorm',
                    'candidate_id':loop['candidate_id'],'parent_id':plan['id'],'title':f'自动实验 {iteration+1} · C500 独立评测'})
                evaluation=self.wait(loop,evaluation)
                trial.update(evaluation_run=evaluation['id'],status=evaluation['status'],candidate_hash=digest)
                result=evaluation.get('result') or {}
                trial['speedup']=result.get('speedup');trial['correctness']=result.get('correctness')
                if result.get('correctness') is True and result.get('speedup') is not None:
                    if best is None or result['speedup']>best['result']['speedup']:
                        best=evaluation
                feedback=('上一轮独立评测：'+str({'config':evaluation.get('agent_proposal',{}).get('config'),
                    'correctness':result.get('correctness'),'speedup':result.get('speedup'),
                    'cases':result.get('cases'),'error':evaluation.get('error')})[:3900])
                parent=evaluation['id']
                self.store.update('loop',loop['id'],trials=trials,best_run=best['id'] if best else None,
                                  best_speedup=best['result']['speedup'] if best else None)
            self.store.update('loop',loop['id'],status='cancelled' if loop['id'] in self.cancelled else 'completed',
                              trials=trials,current_run=None,finished_at=now())
        except Exception as exc:
            self.store.update('loop',loop['id'],status='failed',error=str(exc)[:1000],finished_at=now())
        finally:
            with self.lock:
                self.active=None
                self.cancelled.discard(loop['id'])
