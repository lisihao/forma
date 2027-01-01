import recipes from '../../tools/aesthetic/installed'
import { recipePlugin } from './recipes'
import garments from '../../tools/garment/installed'
import { garmentPlugin } from './garment'
export default [...recipes.map(recipePlugin), ...garments.map(garmentPlugin)]
