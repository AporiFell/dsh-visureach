/** No-model driver for the real installed DSH profile. Loaded only as an audit companion. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export const name = 'ic01-audit-probe'
export const inject = ['tools', 'llm', 'attachments', 'agents']

export function apply(ctx, config) {
  void setTimeout(async () => {
    try {
      const handles = []
      try {
      for (const id of ['full-ic01-a','full-ic01-b']) {
        handles.push(await ctx.agents.create({sessionId:id+'-'+randomUUID(),meta:{cwd:dirname(config.video)},
          agentOptions:{provider:'ic01-audit',model:'synthetic-route'}}))
      }
      const [a,b] = handles.map(handle=>handle.agent)
      const tools = ctx.tools
      for (let retry=0;retry<60 && !tools.schemas(a).some(t=>t.name==='video_open');retry++) await delay(200)
      const initial = tools.schemas(a).map(t=>t.name)
      assert.ok(initial.includes('video_open') && !initial.includes('context_resample'))
      const execute = async (agent,tool,arguments_) => {
        const result = await tools.execute({callId:tool,name:tool,arguments:arguments_,
          agent,signal:new AbortController().signal})
        assert.equal(result.isError,false,JSON.stringify(result).slice(0,2600))
        return result
      }
      // Supply only image capability metadata for the no-model probe. All tool and
      // attachment execution below uses the official host services.
      const llm = ctx.llm
      const previous = llm.resolveModelInfo
      llm.resolveModelInfo = (provider, ...rest) => provider === 'ic01-audit'
        ? Promise.resolve({inputModalities:['image']}) : previous.call(llm,provider,...rest)
      try {
        await execute(a,'observer_guide',{tool:'context_resample'})
        assert.ok(tools.schemas(a).some(t=>t.name==='context_resample'))
        assert.ok(!tools.schemas(b).some(t=>t.name==='context_resample'))
        await execute(a,'video_open',{path:config.video})
        await execute(a,'observation_goal',{goal:'Check an independently authorized native frame.'})
        const frame = await execute(a,'delivery_request',{
          pts:[config.offCataloguePts],reason:'Verify the actual DSH attachment service.'})
        // The official result contains the same content-addressed reference used by MCP.
        assert.ok(JSON.stringify(frame).includes(config.nativePng),JSON.stringify(frame).slice(0,600))
        await writeFile(config.out,JSON.stringify({passed:true,real_scope_registration:true,
          original_attachment_service:true,pts:config.offCataloguePts,native_png_sha256:config.nativePng,
          simulated_model_metadata_only:true,model_turns:0})+'\n')
      } finally {
        llm.resolveModelInfo = previous
      }
      } finally {
        await Promise.all(handles.map(handle=>handle.dispose()))
      }
    } catch (error) {
      await writeFile(config.out,JSON.stringify({passed:false,error:String(error.stack??error)})+'\n')
    }
  }, 0)
}
