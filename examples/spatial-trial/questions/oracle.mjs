export function evaluate(id, values, inputs) {
  let score, left, feasible;
  switch (id) {
    case 'C':
      score = values.distance * values.repeats;
      left = inputs.source - inputs.loss * values.distance;
      feasible = left >= inputs.minimum;
      break;
    case 'D':
      score = values.exhaust + values.recovery;
      left = inputs.concentration * values.exhaust / inputs.duration;
      feasible = left <= inputs.maximum;
      break;
    case 'E':
      score = Math.max(values.front, values.rear);
      left = inputs.water + values.front;
      feasible = left <= inputs.maximum;
      break;
    case 'F':
      score = values.acid - values.base;
      left = inputs.baseline + values.acid * inputs.response - values.base * inputs.response;
      feasible = left <= inputs.maximum;
      break;
    default: throw new Error('Unknown relation: ' + id);
  }
  return { score, left, feasible };
}
