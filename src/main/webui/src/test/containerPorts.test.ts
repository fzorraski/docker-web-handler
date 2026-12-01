import { describe, it, expect } from 'vitest'
import { containerPortLinks, isContainerUp } from '../utils/containerPorts'
import { readQuickAction } from '../utils/containerQuickAction'

describe('isContainerUp', () => {
  it('tells running from stopped by the Docker status text', () => {
    expect(isContainerUp('Up 3 minutes')).toBe(true)
    expect(isContainerUp('Exited (0) 2 days ago')).toBe(false)
  })
})

describe('containerPortLinks', () => {
  it('returns nothing when no port is published', () => {
    expect(containerPortLinks({ ports: '-' }, 'host')).toEqual([])
    expect(containerPortLinks({ ports: '' }, 'host')).toEqual([])
  })

  it('builds one link per port and appends the configured path', () => {
    const links = containerPortLinks({ ports: '8080, 9990,', portPaths: { '8080': '/app' } }, '10.0.0.5')
    expect(links).toEqual([
      { port: '8080', href: 'http://10.0.0.5:8080/app' },
      { port: '9990', href: 'http://10.0.0.5:9990' },
    ])
  })
})

describe('readQuickAction', () => {
  it('accepts a well-formed request', () => {
    expect(readQuickAction({ quickAction: { type: 'logs', name: 'api' } })).toEqual({ type: 'logs', name: 'api' })
  })

  it('rejects anything else', () => {
    expect(readQuickAction(null)).toBeNull()
    expect(readQuickAction('terminal')).toBeNull()
    expect(readQuickAction({ quickAction: { type: 'remove', name: 'api' } })).toBeNull()
    expect(readQuickAction({ quickAction: { type: 'logs', name: 42 } })).toBeNull()
    expect(readQuickAction({ quickAction: { type: 'logs', name: '' } })).toBeNull()
  })
})
