// Stands in for the rest of the extension: the tests call these from a page of it.
import { look, type, typeItem } from '../../../../src/extension/page/tab'

Object.assign(globalThis, { look, type, typeItem })
