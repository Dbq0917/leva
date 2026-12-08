import { getKeyPath } from '../../utils'
import type { Tree } from '../../types'

export const isInput = (v: object): v is { __levaInput: true; path: string } => '__levaInput' in v

export const buildTree = (paths: string[], filter?: string): Tree => {
  const tree: Tree = {}
  const _filter = filter ? filter.toLowerCase() : null
  paths.forEach((path) => {
    const [valueKey, folderPath] = getKeyPath(path)
    // The filter only looks at the input name and is case-insensitive.
    if (_filter && valueKey.toLowerCase().indexOf(_filter) === -1) return
    const input = { __levaInput: true as const, path }
    if (!folderPath) {
      tree[valueKey] = input
      return
    }
    // Walk (and create) the folder nodes one segment at a time instead of
    // deep-merging the subtree for every path, which would be quadratic.
    let node = tree
    folderPath.split('.').forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(node, key)) node[key] = {}
      node = node[key] as Tree
    })
    node[valueKey] = input
  })
  return tree
}
