# 候场 / Queuecraft

An independent EVERONE local-first decision experiment about when to use one finite burst of extra service capacity under uncertain arrivals. It is not a queueing forecast, an operations recommendation, a fairness judgment or a promise about real waiting times.

## Defined model

The horizon is eight integer minutes. Each synthetic scenario supplies 0–2 arrivals per minute. Arrivals occur before service. One FIFO station serves one person per minute; one extra token may raise capacity to two for one decision minute. After minute eight, the remaining queue drains at baseline capacity. Waiting cost is the number of people remaining after service in each minute, summed as person-minutes.

The pure engine in public/queuecraft/engine.mjs exports validateCase, evaluatePolicy, comparePolicies and createExample. It returns detached traces with arrivals, queue before arrivals, capacity, served count, queue after service, waiting cost and whether the extra token was used. Policies are either fixed at one declared minute or threshold-based: use the token on the first decision minute whose post-arrival queue reaches threshold 1 or 2. Threshold policies cannot see future arrivals.

## Interaction protocol

The page edits the two synthetic arrival sequences directly, compares the selected fixed minute with both threshold policies, and displays a complete worst-scenario trace. Changing the scenario family recomputes every result; the selected policy remains explicit. JSON import/export is separate and local-only. No identities, probabilities, service priorities, abandonment, heterogeneous service times or real records are modeled.

In the “two bursts” example, a threshold rule reaches worst waiting cost 1 person-minute while the fixed first-minute rule reaches 4. In the “threshold trap” example, the current fixed first-minute rule reaches 5 while the threshold rules reach 4. These values are constructed by the declared model, not evidence that threshold service is generally superior. The engine's comparison is over the policies explicitly passed to it; it does not claim a global optimum over arbitrary adaptive policies.

## Boundary and falsifier

The useful output is a counterexample path: a policy's minute-by-minute consequence and the arrival scenario that makes it worst. A proposed interaction hypothesis is that concrete failure paths help someone notice dependence on future arrivals better than a single average waiting score. A direct falsifier is a controlled comparison in which users given the trace view do not identify the strategy's required assumption more reliably than users given the aggregate score, or routinely treat a finite-scenario winner as a general recommendation.
